import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { createTestNode } from '@repo/engine/testing';
import { CompactLoopbackServer, type WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

const flush = () => new Promise<void>((done) => setTimeout(done, 0));
const graph = (doc: WorkspaceDoc) => doc.getPages()[0]!.sceneGraph;
const position = (doc: WorkspaceDoc, id: string) => {
  const { x, y } = graph(doc).getNode(id)!.components.transform;
  return { x, y };
};
const move = (doc: WorkspaceDoc, id: string, x: number, y: number) =>
  graph(doc).updateComponent(id, 'transform', { x, y });

describe.each(['yjs', 'compact'] as const)('Undo.nextMove on %s', (backend) => {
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
    await local.atomic('Add', () => {
      for (const id of ['a', 'b'])
        graph(local).addNode({ ...createTestNode('rect'), id });
    });
    await local.atomic('Place', () => {
      move(local, 'a', 10, 20);
      move(local, 'b', 30, 40);
    });
    await local.atomic('Move', () => {
      move(local, 'a', 110, 25);
      move(local, 'b', 130, 45);
    });
  });
  afterEach(async () => {
    await Promise.all([local.destroy(), peer.destroy()]);
  });

  it('reads where undo and redo put the elements, writing nothing', async () => {
    expect(local.undo.nextMove('undo')).toEqual(
      new Map([
        ['a', { x: 10, y: 20 }],
        ['b', { x: 30, y: 40 }],
      ]),
    );
    expect(position(local, 'a')).toEqual({ x: 110, y: 25 });
    expect(local.undo.nextMove('redo')).toBeNull();

    await local.undo.undoAsync();
    expect(position(local, 'a')).toEqual({ x: 10, y: 20 });
    expect(position(local, 'b')).toEqual({ x: 30, y: 40 });
    expect(local.undo.nextMove('redo')).toEqual(
      new Map([
        ['a', { x: 110, y: 25 }],
        ['b', { x: 130, y: 45 }],
      ]),
    );
  });

  it('leaves out an element a peer has moved since', async () => {
    await send(local, peer);
    move(peer, 'b', 500, 600);
    await send(peer, local);

    expect(local.undo.nextMove('undo')).toEqual(
      new Map([['a', { x: 10, y: 20 }]]),
    );
    await local.undo.undoAsync();
    expect(position(local, 'a')).toEqual({ x: 10, y: 20 });
    expect(position(local, 'b')).toEqual({ x: 500, y: 600 });
  });

  it('is null once nothing the move wrote is left to revert', async () => {
    await send(local, peer);
    move(peer, 'a', 500, 600);
    move(peer, 'b', 700, 800);
    await send(peer, local);
    expect(local.undo.nextMove('undo')).toBeNull();
  });

  it('is null when the entry does anything besides moving elements', async () => {
    await local.atomic('Move and resize', () => {
      move(local, 'a', 1, 2);
      graph(local).updateComponent('b', 'transform', { width: 999 });
    });
    expect(local.undo.nextMove('undo')).toBeNull();
    await local.atomic('Move and delete', () => {
      move(local, 'a', 3, 4);
      graph(local).removeNode('b');
    });
    expect(local.undo.nextMove('undo')).toBeNull();
  });

  it('is null when a local effect rides the same entry', async () => {
    await local.atomic('Move with effect', () => {
      move(local, 'a', 1, 2);
      local.undo.recordLocalEffect({ apply() {}, revert() {} }, null);
    });
    expect(local.undo.nextMove('undo')).toBeNull();
  });

  it('is null while another action has written over the same position', async () => {
    const held = local.holdAction('Held');
    held.write(() => move(local, 'a', 900, 900));
    expect(local.undo.nextMove('undo')).toBeNull();
    held.discard();
  });
});
