import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import {
  createNode,
  readPlainText,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import {
  AGENT_WRITE_ORIGIN,
  CompactLoopbackServer,
  WorkspaceDoc,
} from '../../src';
import { WorkspaceTesting } from '../../src/testing';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function node(type: 'rect' | 'frame', id: string, x = 0) {
  return {
    ...createTestNode(type, {
      transform: { x, y: 0, width: 10, height: 10, rotation: 0 },
    }),
    id,
    name: id,
  };
}
const rect = (id: string, x = 0) => node('rect', id, x);

describe('WorkspaceDoc on the compact store', () => {
  it('seeds a page, writes nodes and acknowledges every batch through the loopback', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c1' });
    expect(doc.backend).toBe('compact');
    expect(doc.getPages()).toHaveLength(1);
    const page = doc.getPages()[0]!;
    expect(page.emptyCanvasIntroPending).toBe(true);
    await doc.atomic('Add', () => page.sceneGraph.addNode(rect('a')));
    expect(page.sceneGraph.getNode('a')?.name).toBe('a');
    expect(page.emptyCanvasIntroPending).toBe(false);
    await flush();
    expect(doc.compactDocument!.pendingBatches).toHaveLength(0);
    expect(doc.getWorkspaceMeta().workspaceId).toBe('c1');
    await doc.destroy();
  });

  it('sends one atomic action as one batch', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c2' });
    await flush();
    const graph = doc.getPages()[0]!.sceneGraph;
    const sent: number[] = [];
    const compact = doc.compactDocument!;
    const stop = compact.subscribeLedger((event) => {
      if (event.kind === 'committed') sent.push(event.batch.ops.length);
    });
    await doc.atomic('Two', async () => {
      graph.addNode(rect('a'));
      await Promise.resolve();
      graph.addNode(rect('b'));
    });
    await flush();
    expect(sent).toHaveLength(1);
    stop();
    await doc.destroy();
  });

  it('undoes and redoes through HistoryManager, and rolls a failed action back', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c3' });
    const graph = doc.getPages()[0]!.sceneGraph;
    await doc.atomic('Add', () => graph.addNode(rect('a')));
    await doc.atomic('Move', () =>
      graph.updateComponent('a', 'transform', { x: 50 }),
    );
    expect(doc.undo.peekUndoLabel()).toBe('Move');
    await doc.undo.undoAsync();
    expect(graph.getNode('a')?.components.transform.x).toBe(0);
    await doc.undo.undoAsync();
    expect(graph.getNode('a')).toBeUndefined();
    await doc.undo.redoAsync();
    expect(graph.getNode('a')).toBeDefined();
    await expect(
      doc.atomic('Fails', () => {
        graph.updateComponent('a', 'transform', { x: 99 });
        throw new Error('boom');
      }),
    ).rejects.toThrow();
    expect(graph.getNode('a')?.components.transform.x).toBe(0);
    await flush();
    expect(doc.compactDocument!.pendingBatches).toHaveLength(0);
    await doc.destroy();
  });

  it('restores a node where it was after another with its id passed through a removed frame', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c3b' });
    const graph = doc.getPages()[0]!.sceneGraph;
    await doc.atomic('Add', () => {
      for (const id of ['f', 'g']) graph.addNode(node('frame', id));
      graph.addNode(rect('a'));
    });
    await doc.atomic('Replace', () => {
      graph.removeNode('a');
      graph.addNode(rect('a'), 'f');
      graph.moveNode('a', 'g');
      graph.removeNode('f');
    });
    await doc.undo.undoAsync();
    expect(graph.getNode('f')).toBeDefined();
    expect(graph.getNode('a')?.parentId).toBeNull();
    await doc.undo.redoAsync();
    expect(graph.getNode('f')).toBeUndefined();
    expect(graph.getNode('a')?.parentId).toBe('g');
    await doc.destroy();
  });

  it('page CRUD, groups, duplicate and cross-page moves', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c4' });
    const first = doc.getPages()[0]!;
    await doc.atomic('Add', () => {
      first.sceneGraph.addNode(node('frame', 'f'));
      first.sceneGraph.addNode(rect('child'), 'f');
    });
    const second = doc.addPage('Second');
    doc.renamePage(second, 'Renamed');
    expect(doc.getPage(second)?.name).toBe('Renamed');
    const copy = doc.duplicatePage(first.id);
    const copied = doc.getPage(copy)!.sceneGraph;
    expect(copied.getAllNodes().size).toBe(2);
    const [rootId] = copied.getRootIds();
    expect(copied.getChildIds(rootId!)).toHaveLength(1);
    expect(copied.getNode(rootId!)?.id).not.toBe('f');
    const group = doc.addPageGroup('G', 'blue', [second, copy]);
    expect(doc.getPage(second)?.groupId).toBe(group);
    doc.ungroupPageGroup(group);
    expect(doc.getPageGroups()).toHaveLength(0);
    // Move a root to another page: one placement write.
    const target = doc.getPage(second)!.sceneGraph;
    doc.ephemeralLive(() => undefined);
    first.sceneGraph.batchUpdate(() => first.sceneGraph.removeNode('f'));
    expect(first.sceneGraph.getNode('f')).toBeUndefined();
    target.addNode(rect('moved'));
    expect(target.getNode('moved')).toBeDefined();
    doc.removePage(second);
    expect(doc.getPage(second)).toBeUndefined();
    await doc.undo.undoAsync();
    await doc.destroy();
  });

  it('tokens run on the mirror and undo with the scene', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c5' });
    await doc.atomic('Set', () =>
      doc.tokenStore.addSet({ id: 's', name: 'Set', tokens: {} } as never),
    );
    expect(doc.tokenStore.getSet('s')?.name).toBe('Set');
    expect(doc.compactDocument!.isLive('tokenSet', 's')).toBe(true);
    await doc.undo.undoAsync();
    expect(doc.tokenStore.getSet('s')).toBeUndefined();
    await doc.destroy();
  });

  it('captures a snapshot and rebuilds an ephemeral clone from it', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c6' });
    const graph = doc.getPages()[0]!.sceneGraph;
    await doc.atomic('Add', () => graph.addNode(rect('a', 7)));
    doc.addImage('legacy-hash', new Uint8Array([1, 2, 3]));
    const snapshot = doc.captureSnapshot();
    const clone = await WorkspaceDoc.createEphemeralFromSnapshot(snapshot);
    expect(clone.backend).toBe('compact');
    expect(
      clone.getPages()[0]!.sceneGraph.getNode('a')?.components.transform.x,
    ).toBe(7);
    expect(clone.getImage('legacy-hash')).toEqual(new Uint8Array([1, 2, 3]));
    await clone.destroy();
    await doc.destroy();
  });

  it('reopens and edits the leaf of a deeply nested compact workspace snapshot', async () => {
    const depth = 1024;
    const doc = await WorkspaceTesting.openCompact({
      workspaceId: 'deep-compact',
    });
    const page = doc.getPages()[0]!;
    await doc.atomic('Nest frames', () => {
      for (let i = 0; i < depth; i++)
        page.sceneGraph.addNode(
          node('frame', String(i)),
          i === 0 ? null : String(i - 1),
        );
    });
    const clone = await WorkspaceDoc.createEphemeralFromSnapshot(
      doc.captureSnapshot(),
    );
    try {
      const graph = clone.getPage(page.id)!.sceneGraph;
      const leaf = String(depth - 1);
      expect(graph.getDescendants('0').at(-1)?.id).toBe(leaf);
      await clone.atomic('Move innermost frame', () =>
        graph.updateComponent(leaf, 'transform', { x: 21 }),
      );
      expect(graph.getNode(leaf)?.components.transform.x).toBe(21);
      expect(graph.getNode(leaf)?.parentId).toBe(String(depth - 2));
    } finally {
      await clone.destroy();
      await doc.destroy();
    }
  }, 30_000);

  it('revision moves with edits and stays put across an acknowledgement', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c7' });
    await flush();
    const seen: string[] = [];
    const stop = doc.subscribeRevision(() => seen.push(doc.getRevision()));
    const before = doc.getRevision();
    doc.getPages()[0]!.sceneGraph.addNode(rect('a'));
    const edited = doc.getRevision();
    expect(edited).not.toBe(before);
    await flush();
    expect(doc.getRevision()).toBe(edited);
    expect(seen).toContain(edited);
    stop();
    await doc.destroy();
  });

  it('two documents on one validating server see each other', async () => {
    const seed = await WorkspaceTesting.openCompact({ workspaceId: 'c8' });
    await flush();
    const pageId = seed.getPages()[0]!.id;
    seed.compactDocument!.loadAllPages();
    const bytes = encodeSnapshot(seed.compactDocument!.committed, {
      clocks: true,
    });
    const server = new CompactLoopbackServer({ state: decodeSnapshot(bytes) });
    const a = await WorkspaceTesting.openCompact({
      workspaceId: 'c8',
      compact: { transport: server, snapshot: bytes },
    });
    const b = await WorkspaceTesting.openCompact({
      workspaceId: 'c8',
      compact: { transport: server, snapshot: bytes },
    });
    a.getPage(pageId)!.sceneGraph.addNode(rect('from-a'));
    await flush();
    expect(b.getPage(pageId)!.sceneGraph.getNode('from-a')).toBeDefined();
    b.removePage(pageId);
    await flush();
    expect(a.getPage(pageId)).toBeUndefined();
    await Promise.all([a.destroy(), b.destroy(), seed.destroy()]);
  });

  it('honours the edit-authority guard', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'c9' });
    const remove = doc.installLocalMutationGuard(() => {
      throw new Error('read only');
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(() => graph.addNode(rect('a'))).toThrow('read only');
    expect(() =>
      doc.tokenStore.addSet({ id: 's', name: 'S', tokens: {} } as never),
    ).toThrow('read only');
    remove();
    graph.addNode(rect('a'));
    expect(graph.getNode('a')).toBeDefined();
    await doc.destroy();
  });

  it('reloads a committed page and resends its unanswered changes', async () => {
    const workspaceId = `compact-persist-${crypto.randomUUID()}`;
    const first = await WorkspaceDoc.open({ workspaceId, backend: 'compact' });
    const pageId = first.getPages()[0]!.id;
    try {
      await first.atomic('Add', () =>
        first.getPage(pageId)!.sceneGraph.addNode(rect('kept', 3)),
      );
      await flush();
      expect(first.compactDocument!.pendingBatches).toHaveLength(0);
    } finally {
      await first.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 150));

    const offline = new CompactLoopbackServer({ autoFlush: false });
    const editing = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
      compact: { transport: offline },
    });
    try {
      expect(editing.getPages().map((page) => page.id)).toEqual([pageId]);
      const graph = editing.getPage(pageId)!.sceneGraph;
      expect(graph.getNode('kept')?.components.transform.x).toBe(3);
      await editing.atomic('Add', () => graph.addNode(rect('offline', 9)));
      expect(editing.compactDocument!.pendingBatches).toHaveLength(1);
    } finally {
      await editing.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 150));

    const reopened = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
    });
    try {
      expect(reopened.getPages().map((page) => page.id)).toEqual([pageId]);
      const graph = reopened.getPage(pageId)!.sceneGraph;
      expect(graph.getNode('kept')?.components.transform.x).toBe(3);
      expect(graph.getNode('offline')?.components.transform.x).toBe(9);
      await flush();
      expect(reopened.compactDocument!.pendingBatches).toHaveLength(0);
    } finally {
      await reopened.destroy();
    }
  });

  it('opens an empty copy from a server snapshot, keeps it and its cursor across a reload, and replaces it on request', async () => {
    const workspaceId = `compact-from-snapshot-${crypto.randomUUID()}`;
    const source = await WorkspaceTesting.openCompact({ workspaceId });
    const pageId = source.getPages()[0]!.id;
    await source.atomic('Add', () =>
      source.getPage(pageId)!.sceneGraph.addNode(rect('from-server', 4)),
    );
    source.addFont({
      id: 'font-1',
      family: 'Inter',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([1, 2, 3]),
    });
    await flush();
    const capture = source.captureSnapshot();
    const { decodeCompactWorkspaceCapture } =
      await import('../../src/compact/compactWorkspaceSnapshot');
    const { committed, resources } = decodeCompactWorkspaceCapture(
      capture.update,
    );
    await source.destroy();

    expect(await WorkspaceDoc.readStoredCompactCursor(workspaceId)).toBeNull();
    const offline = new CompactLoopbackServer({ autoFlush: false });
    const pendingEdit = {
      opId: 'carried',
      baseSeq: 0,
      ops: [
        {
          op: 'set' as const,
          kind: 'page' as const,
          id: pageId,
          key: 'sys:name',
          value: 'Carried',
        },
      ],
    };
    const opened = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
      onFreshDocument: async () => 'await-authority',
      compact: {
        transport: offline,
        snapshot: committed,
        resources,
        pending: [pendingEdit],
      },
    });
    expect(opened.isAwaitingAuthority()).toBe(false);
    expect(
      opened.getPage(pageId)!.sceneGraph.getNode('from-server')?.components
        .transform.x,
    ).toBe(4);
    expect(opened.getPage(pageId)!.name).toBe('Carried');
    expect(opened.getFont('font-1')?.family).toBe('Inter');
    opened.persistCompactCursor({
      generation: 3,
      serverSeq: 7,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    await opened.destroy();
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(await WorkspaceDoc.readStoredCompactCursor(workspaceId)).toEqual({
      generation: 3,
      serverSeq: 7,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    const reopened = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
      compact: { transport: new CompactLoopbackServer({ autoFlush: false }) },
    });
    expect(reopened.compactStoredCursorAtOpen).toMatchObject({
      generation: 3,
      serverSeq: 7,
    });
    expect(
      reopened.getPage(pageId)!.sceneGraph.getNode('from-server'),
    ).toBeDefined();
    // The carried edit is still pending (never answered) and still applied.
    expect(
      reopened.compactDocument!.pendingBatches.map((batch) => batch.opId),
    ).toEqual(['carried']);
    await reopened.destroy();
    await new Promise((resolve) => setTimeout(resolve, 150));

    const newer = await WorkspaceTesting.openCompact({ workspaceId });
    const newerPage = newer.getPages()[0]!.id;
    await flush();
    const newerCommitted = decodeCompactWorkspaceCapture(
      newer.captureSnapshot().update,
    ).committed;
    await newer.destroy();
    const replaced = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
      compact: {
        transport: new CompactLoopbackServer({ autoFlush: false }),
        snapshot: newerCommitted,
        replaceStored: true,
      },
    });
    expect(replaced.getPages().map((page) => page.id)).toEqual([newerPage]);
    expect(replaced.compactDocument!.pendingBatches).toHaveLength(0);
    expect(replaced.compactStoredCursorAtOpen).toBeNull();
    await replaced.destroy();
  });

  it('compacts the log into the snapshot and reopens lazily from it', async () => {
    const workspaceId = `compact-compaction-${crypto.randomUUID()}`;
    const doc = await WorkspaceDoc.open({ workspaceId, backend: 'compact' });
    const pageId = doc.getPages()[0]!.id;
    const second = doc.addPage('Second');
    await doc.atomic('Add', () => {
      doc.getPage(pageId)!.sceneGraph.addNode(rect('one', 1));
      doc.getPage(second)!.sceneGraph.addNode(rect('two', 2));
    });
    await flush();
    const persistence = (
      doc as unknown as {
        compactPersistence: {
          compact(): Promise<void>;
          flush(): Promise<void>;
        };
      }
    ).compactPersistence;
    await persistence.compact();
    await persistence.flush();
    await doc.destroy();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const reopened = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
      compact: { eagerPages: false, firstPageId: pageId },
    });
    expect(reopened.getPage(second)!.isSceneGraphLoaded).toBe(false);
    expect(reopened.getPage(pageId)!.sceneGraph.getNode('one')).toBeDefined();
    await reopened.loadRemainingPages();
    expect(
      reopened.getPage(second)!.sceneGraph.getNode('two')?.components.transform
        .x,
    ).toBe(2);
    await reopened.destroy();
  });

  it('converts an open Yjs document (scene, tokens, resources)', async () => {
    const source = await WorkspaceTesting.open({
      workspaceId: 'convert',
      backend: 'yjs',
    });
    const page = source.getPages()[0]!;
    await source.atomic('Add', () => {
      page.sceneGraph.addNode(node('frame', 'f', 4));
      page.sceneGraph.addNode(rect('r', 2), 'f');
      source.tokenStore.addSet({ id: 's', name: 'Set', tokens: {} } as never);
    });
    source.addImage('legacy-hash', new Uint8Array([9]));
    const compact = await WorkspaceDoc.createCompactFromWorkspace(source);
    expect(compact.backend).toBe('compact');
    const graph = compact.getPage(page.id)!.sceneGraph;
    expect(graph.getChildIds('f')).toEqual(['r']);
    expect(graph.getNode('f')?.components.transform.x).toBe(4);
    expect(compact.tokenStore.getSet('s')?.name).toBe('Set');
    expect(compact.getImage('legacy-hash')).toEqual(new Uint8Array([9]));
    await compact.atomic('Edit', () =>
      graph.updateComponent('r', 'transform', { x: 30 }),
    );
    await compact.undo.undoAsync();
    expect(graph.getNode('r')?.components.transform.x).toBe(2);
    await compact.destroy();
    await source.destroy();
  });

  async function openPair() {
    const seed = await WorkspaceTesting.openCompact({ workspaceId: 'c10' });
    await seed.atomic('Add', () =>
      seed.getPages()[0]!.sceneGraph.addNode(rect('a', 1)),
    );
    await flush();
    const pageId = seed.getPages()[0]!.id;
    const bytes = encodeSnapshot(seed.compactDocument!.committed, {
      clocks: true,
    });
    const server = new CompactLoopbackServer({ state: decodeSnapshot(bytes) });
    const a = await WorkspaceTesting.openCompact({
      workspaceId: 'c10',
      compact: { transport: server, snapshot: bytes },
    });
    const b = await WorkspaceTesting.openCompact({
      workspaceId: 'c10',
      compact: { transport: server, snapshot: bytes },
    });
    await seed.destroy();
    return {
      a,
      b,
      server,
      pageId,
      left: a.getPage(pageId)!.sceneGraph,
      right: b.getPage(pageId)!.sceneGraph,
    };
  }

  it.each([
    'exception',
    'revocation',
    'second write',
    'delayed peer',
    'deletion',
  ])(
    'does not publish a stale rollback over a concurrent edit (%s)',
    async (scenario) => {
      const { a, b, server, pageId, left, right } = await openPair();
      let allowed = true;
      const release = a.installLocalMutationGuard(() => {
        if (!allowed) throw new Error('revoked');
      });
      try {
        const head = server.headSeq;
        const remote = () => {
          if (scenario === 'deletion') right.removeNode('a');
          else right.updateComponent('a', 'transform', { x: 72 });
          server.flush();
        };
        await expect(
          a.atomic('Interrupted', async () => {
            left.updateComponent('a', 'transform', { x: 31 });
            await Promise.resolve();
            if (scenario !== 'delayed peer') remote();
            if (scenario === 'second write')
              left.updateComponent('a', 'transform', { x: 49 });
            if (scenario === 'revocation') allowed = false;
            else throw new Error('cancel');
          }),
        ).rejects.toThrow(/cancel|revoked/);
        if (scenario === 'delayed peer') remote();
        server.flush();
        expect(server.rejections).toEqual([]);
        const reopened = await WorkspaceTesting.openCompact({
          workspaceId: 'c10',
          compact: {
            snapshot: encodeSnapshot(server.state!, { clocks: true }),
          },
        });
        try {
          for (const graph of [
            left,
            right,
            reopened.getPage(pageId)!.sceneGraph,
          ])
            expect(graph.getNode('a')?.components.transform.x).toBe(
              scenario === 'deletion' ? undefined : 72,
            );
          expect(server.headSeq).toBe(head + 1);
          expect(a.compactDocument!.pendingBatches).toHaveLength(0);
        } finally {
          await reopened.destroy();
        }
      } finally {
        release();
        await Promise.all([a.destroy(), b.destroy()]);
      }
    },
  );

  it('preserves independent edits and an outer hold when an action is cancelled', async () => {
    const { a, b, server, left, right } = await openPair();
    const outside = { kind: 'typing' };
    a.undo.addTrackedOrigin(outside);
    const release = a.compactDocument!.holdOutbound();
    try {
      left.addNode(rect('earlier'));
      await expect(
        a.atomic('Interrupted', () => {
          left.updateNode('a', { name: 'cancelled' });
          a.compactDocument!.transact(outside, () =>
            left.addNode(rect('other')),
          );
          right.updateNode('a', { name: 'remote' });
          server.flush();
          throw new Error('cancel');
        }),
      ).rejects.toThrow('cancel');
      a.compactDocument!.resendPending();
      server.flush();
      expect(right.getNode('earlier')).toBeUndefined();
      release();
      server.flush();
      for (const graph of [left, right]) {
        expect(graph.getNode('a')?.name).toBe('remote');
        expect(graph.getNode('earlier')).toBeDefined();
        expect(graph.getNode('other')).toBeDefined();
      }
      expect(server.rejections).toEqual([]);
      await a.undo.undoAsync();
      server.flush();
      expect(right.getNode('other')).toBeUndefined();
      expect(right.getNode('earlier')).toBeDefined();
    } finally {
      release();
      a.undo.removeTrackedOrigin(outside);
      await Promise.all([a.destroy(), b.destroy()]);
    }
  });

  it.each(['peer', 'independent typing', 'agent'])(
    'keeps %s in the same text body when cancelling an edit',
    async (writer) => {
      const { a, b, left, right, server } = await openPair();
      const text = createNode('text');
      try {
        await a.atomic('Text', () => {
          left.addNode(text);
          left.editTextBody(text.id, (body) => body.setPlainText('initial'));
        });
        server.flush();
        await expect(
          a.atomic('Interrupted', async () => {
            left.editTextBody(text.id, (body) => body.setPlainText('cancel'));
            await Promise.resolve();
            const graph = writer === 'peer' ? right : left;
            const type = () =>
              graph.editTextBody(text.id, (body) =>
                body.setPlainText('Łódź 👩‍💻'),
              );
            if (writer === 'peer') type();
            else
              a.compactDocument!.transact(
                writer === 'agent' ? AGENT_WRITE_ORIGIN : { kind: 'typing' },
                type,
              );
            server.flush();
            throw new Error('cancel');
          }),
        ).rejects.toThrow('cancel');
        server.flush();
        const check = (value: string) => {
          for (const graph of [left, right])
            expect(readPlainText(graph.textBodyFragment(text.id)!)).toBe(value);
          expect(server.rejections).toEqual([]);
        };
        check('Łódź 👩‍💻');
        await a.atomic('Continue typing', () =>
          left.editTextBody(text.id, (body) => body.setPlainText('next')),
        );
        server.flush();
        check('next');
        await a.undo.undoAsync();
        server.flush();
        check('Łódź 👩‍💻');
      } finally {
        await Promise.all([a.destroy(), b.destroy()]);
      }
    },
  );

  it.each([
    'append',
    'replace',
    'component override',
    'component doc',
    'rich text',
    'replace then another cancelled write',
  ])(
    'preserves independent typing after an interrupted edit (%s)',
    async (scenario) => {
      const replace = scenario !== 'append';
      const { a, b, left, right, server } = await openPair();
      const text = createNode('text');
      const typing = { kind: 'typing' };
      a.undo.addTrackedOrigin(typing);
      try {
        await a.atomic('Text', () => {
          left.addNode(text);
          left.editTextBody(text.id, (body) => body.setPlainText('initial'));
        });
        server.flush();
        await expect(
          a.atomic('Interrupted', () => {
            left.editTextBody(text.id, (body) => body.setPlainText('cancel'));
            if (replace)
              a.compactDocument!.transact(typing, () => {
                if (scenario === 'component doc') {
                  const doc = new Y.Doc();
                  try {
                    const fragment = doc.getXmlFragment('body');
                    setPlainTextOnYFragment(fragment, 'Łódź');
                    left.updateComponent(text.id, 'text', { doc: fragment });
                  } finally {
                    doc.destroy();
                  }
                } else
                  left.editTextBody(text.id, (body) => {
                    if (scenario === 'component override')
                      body.materializeTextOverride('Łódź');
                    else if (scenario === 'rich text')
                      body.replaceContent({
                        type: 'doc',
                        content: [
                          {
                            type: 'paragraph',
                            content: [{ type: 'text', text: 'Łódź' }],
                          },
                        ],
                      });
                    else body.setPlainText('Łódź');
                  });
              });
            if (scenario === 'replace then another cancelled write')
              left.editTextBody(text.id, (body) =>
                body.setPlainText('cancel again'),
              );
            a.compactDocument!.transact(typing, () =>
              left.editTextBody(text.id, ({ fragment }) => {
                const paragraph = fragment.get(0);
                const run =
                  paragraph instanceof Y.XmlElement
                    ? paragraph.get(0)
                    : undefined;
                if (!(run instanceof Y.XmlText)) throw new Error('Missing run');
                run.insert(run.length, '!');
              }),
            );
            throw new Error('cancel');
          }),
        ).rejects.toThrow('cancel');
        server.flush();
        for (const graph of [left, right])
          expect(readPlainText(graph.textBodyFragment(text.id)!)).toBe(
            replace ? 'Łódź!' : 'initial!',
          );
        await a.undo.undoAsync();
        server.flush();
        for (const graph of [left, right])
          expect(readPlainText(graph.textBodyFragment(text.id)!)).toBe(
            'initial',
          );
        await a.undo.redoAsync();
        server.flush();
        for (const graph of [left, right])
          expect(readPlainText(graph.textBodyFragment(text.id)!)).toBe(
            replace ? 'Łódź!' : 'initial!',
          );
        expect(server.rejections).toEqual([]);
      } finally {
        a.undo.removeTrackedOrigin(typing);
        await Promise.all([a.destroy(), b.destroy()]);
      }
    },
  );

  it('does not keep a cancelled page alive just because its first node dismissed the intro', async () => {
    const { a, b, server } = await openPair();
    try {
      const head = server.headSeq;
      await expect(
        a.atomic('Cancelled page', () => {
          const id = a.addPage('Temporary');
          a.getPage(id)!.sceneGraph.addNode(rect('temporary'));
          expect(a.getPage(id)!.emptyCanvasIntroPending).toBe(false);
          throw new Error('cancel');
        }),
      ).rejects.toThrow('cancel');
      server.flush();
      expect(server.rejections).toEqual([]);
      for (const doc of [a, b]) expect(doc.getPages()).toHaveLength(1);
      expect(server.headSeq).toBe(head);
    } finally {
      await Promise.all([a.destroy(), b.destroy()]);
    }
  });

  it.each(['add', 'move'])(
    'keeps the minimum new page and frame hierarchy needed by a separate %s',
    async (operation) => {
      const { a, b, left, server } = await openPair();
      let pageId = '';
      const typing = { kind: 'typing' };
      a.undo.addTrackedOrigin(typing);
      try {
        await expect(
          a.atomic('Cancelled import', () => {
            pageId = a.addPage('New');
            const target = a.getPage(pageId)!.sceneGraph;
            target.addNode(node('frame', 'parent'));
            target.addNode(node('frame', 'nested'), 'parent');
            target.addNode(rect('temporary'), 'nested');
            a.compactDocument!.transact(typing, () => {
              if (operation === 'add') target.addNode(rect('kept'), 'nested');
              else target.transferSubtreeFrom(left, 'a', 'nested', 0);
            });
            throw new Error('cancel');
          }),
        ).rejects.toThrow('cancel');
        server.flush();
        expect(server.rejections).toEqual([]);
        for (const doc of [a, b]) {
          const target = doc.getPage(pageId)!.sceneGraph;
          expect(doc.getPage(pageId)!.emptyCanvasIntroPending).toBe(false);
          expect(target.getChildIds('parent')).toEqual(['nested']);
          expect(target.getChildIds('nested')).toEqual([
            operation === 'add' ? 'kept' : 'a',
          ]);
          expect(target.getNode('temporary')).toBeUndefined();
        }
      } finally {
        a.undo.removeTrackedOrigin(typing);
        await Promise.all([a.destroy(), b.destroy()]);
      }
    },
  );

  it('keeps an earlier offline edit across a rejected import and a reload', async () => {
    const workspaceId = crypto.randomUUID();
    const transport = new CompactLoopbackServer({ autoFlush: false });
    const doc = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
      compact: { transport },
    });
    try {
      const graph = doc.getPages()[0]!.sceneGraph;
      await doc.atomic('Keep', () => graph.addNode(rect('kept', 14)));
      const pending = [...doc.compactDocument!.pendingBatches];
      await expect(
        doc.atomic('Cancel', async () => {
          graph.updateComponent('kept', 'transform', { x: 51 });
          graph.addNode(rect('cancelled'));
          await doc.flushPersistence();
          throw new Error('cancel');
        }),
      ).rejects.toThrow('cancel');
      expect(doc.compactDocument!.pendingBatches).toEqual(pending);
      await doc.flushPersistence();
    } finally {
      await doc.destroy();
    }
    const reopened = await WorkspaceDoc.open({
      workspaceId,
      backend: 'compact',
    });
    try {
      const graph = reopened.getPages()[0]!.sceneGraph;
      expect(graph.getNode('kept')?.components.transform.x).toBe(14);
      expect(graph.getNode('cancelled')).toBeUndefined();
    } finally {
      await reopened.destroy();
    }
  });
});
