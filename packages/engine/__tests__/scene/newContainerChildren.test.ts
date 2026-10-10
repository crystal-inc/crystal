import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { SYS_INDEX, SYS_PARENT_ID } from '../../src/scene/keys';
import { createTestNode } from '../../src/testing';

function fixture() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const origin = Symbol('local');
  const graph = new SceneGraph(doc, nodes, origin);
  graph.addNode({ ...createTestNode('frame'), id: 'old' });
  for (const id of ['a', 'b', 'c']) {
    graph.addNode({ ...createTestNode('rect'), id }, 'old');
  }
  return { doc, nodes, origin, graph };
}

it('wraps in one publication, preserves exact undo, and still merges concurrent inserts', () => {
  const { doc, nodes, origin, graph } = fixture();
  const undo = new Y.UndoManager(nodes, { trackedOrigins: new Set([origin]) });
  const peerDoc = new Y.Doc();
  const peer = new SceneGraph(peerDoc, peerDoc.getMap('nodes'), Symbol('peer'));
  try {
    const before = ['a', 'b', 'c'].map((id) => ({
      id,
      data: nodes.get(id)!.toJSON(),
    }));
    const keys = before.map(({ data }) => data[SYS_INDEX]).sort();
    const snapshots: string[][] = [];
    const unsubscribe = graph.subscribeAll(() =>
      snapshots.push([...graph.getChildIds('new')]),
    );
    graph.addNodeWithReparentedChildren(
      { ...createTestNode('frame'), id: 'new' },
      null,
      undefined,
      ['c', 'a', 'b'],
    );
    unsubscribe();
    expect(snapshots).toEqual([['c', 'a', 'b']]);
    expect(['c', 'a', 'b'].map((id) => nodes.get(id)!.get(SYS_INDEX))).toEqual(
      keys,
    );
    expect(graph.getChildIds('old')).toEqual([]);
    undo.stopCapturing();
    expect(undo.undoStack).toHaveLength(1);
    undo.undo();
    expect(graph.getNode('new')).toBeUndefined();
    expect(
      ['a', 'b', 'c'].map((id) => ({ id, data: nodes.get(id)!.toJSON() })),
    ).toEqual(before);
    undo.redo();
    expect(graph.getChildIds('new')).toEqual(['c', 'a', 'b']);

    Y.applyUpdate(peerDoc, Y.encodeStateAsUpdate(doc));
    graph.addNode({ ...createTestNode('rect'), id: 'local-insert' }, 'new', 1);
    peer.addNode({ ...createTestNode('rect'), id: 'peer-insert' }, 'new', 1);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peerDoc));
    Y.applyUpdate(peerDoc, Y.encodeStateAsUpdate(doc));
    expect(graph.getChildIds('new')).toEqual(peer.getChildIds('new'));
    expect(new Set(graph.getChildIds('new'))).toEqual(
      new Set(['c', 'a', 'b', 'local-insert', 'peer-insert']),
    );
    expect(
      graph.getChildIds('new').filter((id) => ['a', 'b', 'c'].includes(id)),
    ).toEqual(['c', 'a', 'b']);
    // A later mutation must use the allocator's updated membership and order.
    graph.batchUpdate(() => {
      graph.moveNode('a', 'old');
      graph.addNode({ ...createTestNode('rect'), id: 'later' }, 'new', 1);
      graph.moveNode('a', 'new');
    });
    expect(graph.getChildIds('new')[1]).toBe('later');
    expect(graph.getChildIds('new').at(-1)).toBe('a');
  } finally {
    undo.destroy();
    graph.destroy();
    peer.destroy();
    doc.destroy();
    peerDoc.destroy();
  }
});

it.each(['collision', 'invalid', 'repeated-child'] as const)(
  'falls back to normal allocation for %s without changing final child order',
  (kind) => {
    const { doc, nodes, graph } = fixture();
    try {
      if (kind === 'collision')
        nodes.get('b')!.set(SYS_INDEX, nodes.get('a')!.get(SYS_INDEX));
      if (kind === 'invalid') nodes.get('b')!.set(SYS_INDEX, 'bad!');
      const ids =
        kind === 'repeated-child' ? ['c', 'a', 'b', 'c'] : ['c', 'a', 'b'];
      graph.addNodeWithReparentedChildren(
        { ...createTestNode('frame'), id: 'new' },
        null,
        undefined,
        ids,
      );
      const expected =
        kind === 'repeated-child' ? ['a', 'b', 'c'] : ['c', 'a', 'b'];
      expect(graph.getChildIds('new')).toEqual(expected);
      const entries = graph.getChildEntries('new');
      expect(new Set(entries.map((entry) => entry.index)).size).toBe(3);
      expect(
        entries.every((entry) => /^[A-Za-z][A-Za-z0-9]+$/.test(entry.index)),
      ).toBe(true);
      expect(expected.map((id) => nodes.get(id)!.get(SYS_PARENT_ID))).toEqual([
        'new',
        'new',
        'new',
      ]);
      graph.addNode({ ...createTestNode('rect'), id: 'later' }, 'new', 1);
      expect(graph.getChildIds('new')[1]).toBe('later');
    } finally {
      graph.destroy();
      doc.destroy();
    }
  },
);

it('rejects an existing parent before changing any node', () => {
  const { doc, nodes, graph } = fixture();
  try {
    const before = nodes.toJSON();
    expect(() =>
      graph.addNodeWithReparentedChildren(
        { ...createTestNode('frame'), id: 'old' },
        null,
        undefined,
        ['a'],
      ),
    ).toThrow();
    expect(nodes.toJSON()).toEqual(before);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('keeps a projected adapter on its own write surface', () => {
  const { doc, nodes, graph } = fixture();
  try {
    const before = nodes.toJSON();
    const writes: string[] = [];
    const adapter = Object.assign(Object.create(graph) as SceneGraph, {
      batchUpdate: (fn: () => void) => fn(),
      addNode: () => writes.push('add'),
      moveNode: (id: string) => writes.push(id),
    });
    adapter.addNodeWithReparentedChildren(
      { ...createTestNode('frame'), id: 'new' },
      null,
      undefined,
      ['c', 'a', 'b'],
    );
    expect(writes).toEqual(['add', 'c', 'a', 'b']);
    expect(nodes.toJSON()).toEqual(before);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('preserves installed write hooks on an exact native receiver', () => {
  const { doc, graph } = fixture();
  const move = vi.spyOn(graph, 'moveNode');
  try {
    graph.addNodeWithReparentedChildren(
      { ...createTestNode('frame'), id: 'new' },
      null,
      undefined,
      ['c', 'a', 'b'],
    );
    expect(move.mock.calls).toEqual([
      ['c', 'new'],
      ['a', 'new'],
      ['b', 'new'],
    ]);
    expect(graph.getChildIds('new')).toEqual(['c', 'a', 'b']);
  } finally {
    move.mockRestore();
    graph.destroy();
    doc.destroy();
  }
});
