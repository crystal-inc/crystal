import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { createTestNode } from '@repo/engine/testing';
import { CompactLoopbackServer, type WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

const flush = () => new Promise<void>((done) => setTimeout(done, 0));
const rect = (name: string) => ({ ...createTestNode('rect'), id: 'x', name });
const graph = (doc: WorkspaceDoc) => doc.getPages()[0]!.sceneGraph;

describe.each(['yjs', 'compact'] as const)(
  'coalesced node changes on %s',
  (backend) => {
    let local: WorkspaceDoc;
    let peer: WorkspaceDoc;
    let send: (from: WorkspaceDoc, to: WorkspaceDoc) => Promise<void>;
    beforeEach(async () => {
      const workspaceId = crypto.randomUUID();
      if (backend === 'yjs') {
        local = await WorkspaceTesting.open({ workspaceId });
        peer = await WorkspaceTesting.openFromUpdate(
          { workspaceId },
          Y.encodeStateAsUpdate(local.ydoc),
        );
        send = async (from, to) => {
          Y.applyUpdate(
            to.ydoc,
            Y.encodeStateAsUpdate(from.ydoc, Y.encodeStateVector(to.ydoc)),
          );
        };
      } else {
        const seed = await WorkspaceTesting.openCompact({ workspaceId });
        await flush();
        seed.compactDocument!.loadAllPages();
        const snapshot = encodeSnapshot(seed.compactDocument!.committed, {
          clocks: true,
        });
        const transport = new CompactLoopbackServer({
          state: decodeSnapshot(snapshot),
        });
        await seed.destroy();
        local = await WorkspaceTesting.openCompact({
          workspaceId,
          compact: { snapshot, transport },
        });
        peer = await WorkspaceTesting.openCompact({
          workspaceId,
          compact: { snapshot, transport },
        });
        send = flush;
      }
      vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      await Promise.all([local.destroy(), peer.destroy()]);
    });

    it('restores the peer replacement when two deletions form one entry', async () => {
      graph(local).addNode(rect('Mine original'));
      await send(local, peer);
      local.undo.clear();
      graph(local).removeNode('x');
      await send(local, peer);
      graph(peer).addNode(rect('Agent replacement'));
      await send(peer, local);
      graph(local).removeNode('x');
      expect(local.undo.history.undoDepth).toBe(1);
      if (backend === 'yjs')
        expect(local.undo.history.retainedCount).toBeGreaterThan(0);
      await local.undo.undoAsync();
      expect(graph(local).getNode('x')?.name).toBe('Agent replacement');
      await send(local, peer);
      expect(graph(peer).getNode('x')?.name).toBe('Agent replacement');
      await local.undo.redoAsync();
      expect(graph(local).getNode('x')).toBeUndefined();
      await send(local, peer);
      expect(graph(peer).getNode('x')).toBeUndefined();
      local.undo.clear();
      expect(local.undo.history.retainedCount).toBe(0);
    });

    it.each(['together', 'separate'] as const)(
      'leaves a peer replacement intact (%s batches)',
      async (mode) => {
        graph(local).addNode(rect('Mine'));
        await send(local, peer);
        if (mode === 'together')
          await peer.atomic('Replace', () => {
            graph(peer).removeNode('x');
            graph(peer).addNode(rect('Replacement'));
          });
        else {
          graph(peer).removeNode('x');
          await send(peer, local);
          graph(peer).addNode(rect('Replacement'));
        }
        await send(peer, local);
        graph(local).removeNode('x');
        expect(local.undo.history.undoDepth).toBe(1);
        await local.undo.undoAsync();
        expect(graph(local).getNode('x')?.name).toBe('Replacement');
        await send(local, peer);
        await peer.atomic('Replace again', () => {
          graph(peer).removeNode('x');
          graph(peer).addNode(rect('Later incarnation'));
        });
        await send(peer, local);
        await local.undo.redoAsync();
        expect(graph(local).getNode('x')?.name).toBe('Later incarnation');
      },
    );

    it('undoes a continuous replacement and folds creating and deleting the same incarnation', async () => {
      graph(local).addNode(rect('Original'));
      local.undo.clear();
      graph(local).removeNode('x');
      graph(local).addNode(rect('Replacement'));
      await local.undo.undoAsync();
      expect(graph(local).getNode('x')?.name).toBe('Original');
      await local.undo.redoAsync();
      expect(graph(local).getNode('x')?.name).toBe('Replacement');

      graph(local).removeNode('x');
      local.undo.clear();
      graph(local).addNode(rect('Transient'));
      graph(local).removeNode('x');
      await local.undo.undoAsync();
      expect(graph(local).getNode('x')).toBeUndefined();
      expect(local.undo.canRedo()).toBe(false);
    });

    it('keeps a peer replacement restored after its creation and deletion arrived together', async () => {
      graph(local).addNode(rect('Original'));
      await send(local, peer);
      graph(peer).removeNode('x');
      await send(peer, local);
      const release = peer.compactDocument?.holdOutbound();
      try {
        graph(peer).addNode(rect('Replacement'));
        peer.undo.stopCapturing();
        graph(peer).removeNode('x');
      } finally {
        release?.();
      }
      await send(peer, local);
      expect(graph(local).getNode('x')).toBeUndefined();
      await peer.undo.undoAsync();
      await send(peer, local);
      expect(graph(local).getNode('x')?.name).toBe('Replacement');
      await local.undo.undoAsync();
      expect(graph(local).getNode('x')?.name).toBe('Replacement');
      await send(local, peer);
      expect(graph(peer).getNode('x')?.name).toBe('Replacement');
    });

    it('only undoes the user’s characters when a peer writes between two edits', async () => {
      const textOf = (doc: WorkspaceDoc) => {
        const paragraph = graph(doc).textBodyFragment('x')?.get(0);
        const text =
          paragraph instanceof Y.XmlElement ? paragraph.get(0) : undefined;
        if (!(text instanceof Y.XmlText))
          throw new Error('Expected a text run');
        return text;
      };
      const append = (doc: WorkspaceDoc, chars: string) =>
        graph(doc).editTextBody('x', () => {
          const text = textOf(doc);
          text.insert(text.length, chars);
        });
      graph(local).addNode({ ...createTestNode('text'), id: 'x' });
      graph(local).editTextBody('x', (body) => body.setPlainText('Seed'));
      await send(local, peer);
      local.undo.clear();
      append(local, '1');
      await send(local, peer);
      append(peer, 'A');
      await send(peer, local);
      append(local, '2');
      expect(textOf(local).toString()).toBe('Seed1A2');
      expect(local.undo.history.undoDepth).toBe(1);
      await local.undo.undoAsync();
      expect(textOf(local).toString()).toBe('SeedA');
      await local.undo.redoAsync();
      expect(textOf(local).toString()).toBe('Seed1A2');
    });
  },
);
