import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { SYS_INDEX, SYS_PARENT_ID, SYS_TYPE } from '../../src/scene/keys';

const origin = Symbol('local');
function peer(update?: Uint8Array) {
  const doc = new Y.Doc();
  if (update) Y.applyUpdate(doc, update);
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, origin);
  return { doc, nodes, graph };
}
function frame(id: string) {
  return { ...createNode('frame'), id };
}

describe('collaborative hierarchy', () => {
  it('appends a subtree and changes existing payload without scanning unrelated canonical roots', () => {
    const current = peer();
    const actor = peer();
    try {
      current.graph.batchUpdate(() => {
        current.graph.addNode(frame('anchor'));
        for (let i = 0; i < 500; i++)
          current.graph.addNode({
            ...createNode('rect'),
            id: `unrelated-${i}`,
          });
      });
      current.graph.getRootIds();
      current.graph.getChildIds('anchor');
      Y.applyUpdate(actor.doc, Y.encodeStateAsUpdate(current.doc));
      const vector = Y.encodeStateVector(actor.doc);
      actor.graph.batchUpdate(() => {
        actor.graph.updateComponent('anchor', 'transform', { height: 400 });
        actor.graph.addNode(frame('section'), 'anchor');
        actor.graph.addNode(
          { ...createNode('rect'), id: 'content' },
          'section',
        );
      });
      const update = Y.encodeStateAsUpdate(actor.doc, vector);
      const reads = vi.spyOn(current.nodes, 'get');
      Y.applyUpdate(current.doc, update);
      expect(
        reads.mock.calls.length,
        'an appended subtree must not re-read unrelated parent links',
      ).toBeLessThan(100);
      reads.mockRestore();
      const hydrated = peer(Y.encodeStateAsUpdate(current.doc));
      try {
        const shape = (graph: SceneGraph) =>
          [...graph.getAllNodes()]
            .map(([id, node]) => ({
              id,
              parentId: node.parentId,
              transform: node.components.transform,
            }))
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        expect(shape(current.graph)).toEqual(shape(hydrated.graph));
        expect(current.graph.getRootIds()).toEqual(hydrated.graph.getRootIds());
        expect(current.graph.getChildIds('anchor')).toEqual(['section']);
        expect(current.graph.getAncestors('content').map((n) => n.id)).toEqual([
          'section',
          'anchor',
        ]);
      } finally {
        hydrated.graph.destroy();
        hydrated.doc.destroy();
      }
    } finally {
      current.graph.destroy();
      current.doc.destroy();
      actor.graph.destroy();
      actor.doc.destroy();
    }
  });

  it('projects a new cycle and a child of an undecodable new parent without changing canonical intent', () => {
    const current = peer();
    try {
      current.graph.batchUpdate(() => {
        current.graph.addNode(frame('a'));
        current.graph.addNode(frame('b'));
        current.nodes.get('a')!.set(SYS_PARENT_ID, 'b');
        current.nodes.get('b')!.set(SYS_PARENT_ID, 'a');
        current.graph.addNode(frame('broken'));
        current.nodes.get('broken')!.delete(SYS_TYPE);
        current.graph.addNode(frame('child'), 'broken');
        current.graph.addNode(frame('waiting'), 'late');
      });
      expect(current.nodes.get('a')!.get(SYS_PARENT_ID)).toBe('b');
      expect(current.nodes.get('b')!.get(SYS_PARENT_ID)).toBe('a');
      expect(current.graph.getNode('a')!.parentId).toBeNull();
      expect(current.graph.getNode('b')!.parentId).toBe('a');
      expect(current.graph.getNode('broken')).toBeUndefined();
      expect(current.graph.getNode('child')!.parentId).toBeNull();
      // A real late arrival still reprojects old orphan links.
      expect(current.graph.getNode('waiting')!.parentId).toBeNull();
      current.graph.addNode(frame('late'));
      expect(current.graph.getNode('waiting')!.parentId).toBe('late');
      expect(current.graph.getNode('child')!.parentId).toBeNull();
    } finally {
      current.graph.destroy();
      current.doc.destroy();
    }
  });

  it('projects concurrent opposite moves to the same rooted tree without repairing the CRDT', () => {
    const left = peer();
    left.graph.addNode({ ...createNode('frame'), id: 'a' });
    left.graph.addNode({ ...createNode('frame'), id: 'b' });
    const right = peer(Y.encodeStateAsUpdate(left.doc));
    left.graph.moveNode('a', 'b');
    right.graph.moveNode('b', 'a');
    const leftUpdate = Y.encodeStateAsUpdate(left.doc);
    const rightUpdate = Y.encodeStateAsUpdate(right.doc);
    Y.applyUpdate(left.doc, rightUpdate);
    Y.applyUpdate(right.doc, leftUpdate);
    for (const { graph, nodes, doc } of [left, right]) {
      expect(nodes.get('a')?.get(SYS_PARENT_ID)).toBe('b');
      expect(nodes.get('b')?.get(SYS_PARENT_ID)).toBe('a');
      expect(graph.getNode('a')?.parentId).toBeNull();
      expect(graph.getNodeLive('a')?.parentId).toBeNull();
      expect(graph.getRootIds()).toEqual(['a']);
      expect(graph.getChildIds('a')).toEqual(['b']);
      expect(graph.getAncestors('b').map((n) => n.id)).toEqual(['a']);
      expect(graph.getDescendants('a').map((n) => n.id)).toEqual(['b']);
      expect(
        peer(Y.encodeStateAsUpdate(doc)).graph.getNode('a')?.parentId,
      ).toBeNull();
    }
  });

  it('converges after three concurrent moves regardless of delivery order or hydration', () => {
    const seed = peer();
    for (const id of ['a', 'b', 'c']) seed.graph.addNode(frame(id));
    const initial = Y.encodeStateAsUpdate(seed.doc);
    const peers = [peer(initial), peer(initial), peer(initial)];
    peers[0]!.graph.moveNode('a', 'b');
    peers[1]!.graph.moveNode('b', 'c');
    peers[2]!.graph.moveNode('c', 'a');
    const updates = peers.map(({ doc }) => Y.encodeStateAsUpdate(doc));
    peers.forEach(({ doc }, i) => {
      for (const offset of [1, 2])
        Y.applyUpdate(doc, updates[(i + offset) % 3]!);
    });
    for (const { graph, doc } of peers) {
      for (const view of [graph, peer(Y.encodeStateAsUpdate(doc)).graph]) {
        expect(
          [...view.getAllNodes()].map(([id, n]) => [id, n.parentId]).sort(),
        ).toEqual([
          ['a', null],
          ['b', 'c'],
          ['c', 'a'],
        ]);
        expect(view.getDescendants('a').map((n) => n.id)).toEqual(['c', 'b']);
        expect(view.getAncestors('b').map((n) => n.id)).toEqual(['c', 'a']);
      }
    }
  });

  it('notifies unchanged children when a deleted parent makes them roots, then restores intent on Undo', () => {
    const { graph, doc, nodes } = peer();
    graph.addNode(frame('parent'));
    graph.addNode(frame('child'), 'parent');
    const undo = new Y.UndoManager(nodes, {
      trackedOrigins: new Set([origin]),
    });
    const roots = graph.getRootIds();
    const child = graph.getNode('child');
    const onChild = vi.fn();
    const onRoots = vi.fn();
    const reparented = vi.fn();
    graph.subscribeNode('child', onChild);
    graph.subscribeChildren(null, onRoots);
    graph.setHooks({ onNodeReparented: reparented });
    graph.getRecentNodeChanges();
    graph.removeNodeOnly('parent');
    expect(nodes.get('child')?.get(SYS_PARENT_ID)).toBe('parent');
    expect(graph.getNode('child')?.parentId).toBeNull();
    expect(graph.getRootIds()).toEqual(['child']);
    expect(graph.getRootIds()).not.toBe(roots);
    expect(onChild).toHaveBeenCalledWith(graph.getNode('child'));
    expect(onRoots).toHaveBeenCalledWith(['child']);
    expect(reparented).toHaveBeenLastCalledWith('child', 'parent', null);
    expect(new Set(graph.getRecentNodeChanges().keys())).toEqual(
      new Set(['parent', 'child']),
    );
    const replay = peer(Y.encodeStateAsUpdate(doc));
    expect(replay.graph.getRootIds()).toEqual(['child']);
    // Projection adds no transaction; only the authored deletion is tracked.
    expect(undo.undoStack).toHaveLength(1);
    undo.undo();
    expect(graph.getNode('child')?.parentId).toBe('parent');
    expect(graph.getChildIds('parent')).toEqual(['child']);
    expect(graph.getNode('child')?.components).toBe(child?.components);
    expect(reparented).toHaveBeenLastCalledWith('child', null, 'parent');
    undo.destroy();
  });

  it('restores a late parent and projects self, missing and non-string parents in live and cached reads', () => {
    const { graph, doc, nodes } = peer();
    graph.addNode(frame('child'), 'late');
    expect(graph.getRootIds()).toEqual(['child']);
    const childRoots = graph.getRootIds();
    const onChild = vi.fn();
    graph.subscribeNode('child', onChild);
    doc.transact(() => {
      graph.addNode(frame('late'));
      expect(graph.getNode('child')?.parentId).toBe('late');
      expect(graph.getNodeLive('child')?.parentId).toBe('late');
      expect(graph.getAllNodes().get('child')?.parentId).toBe('late');
      expect(graph.getChildIdsLive('late')).toEqual(['child']);
      expect(graph.getRootIds()).toEqual(['late']);
    });
    expect(onChild).toHaveBeenCalledOnce();
    expect(graph.getRootIds()).not.toBe(childRoots);
    graph.moveNode('child', 'child');
    expect(graph.getNode('child')?.parentId).toBeNull();
    graph.addNode({ ...createNode('rect'), id: 'rect' });
    graph.moveNode('child', 'rect');
    expect(graph.getNode('child')?.parentId).toBe('rect');
    expect(graph.getChildIds('rect')).toEqual(['child']);
    nodes.get('child')!.set(SYS_PARENT_ID, 42);
    expect(graph.getNodeLive('child')?.parentId).toBeNull();
    expect(graph.getAllNodes().get('child')?.parentId).toBeNull();
  });

  it('reprojects unchanged cycle members when Undo reinstates or removes an edge', () => {
    const { graph, nodes } = peer();
    graph.addNode(frame('a'));
    graph.addNode(frame('b'));
    graph.moveNode('a', 'b');
    const undo = new Y.UndoManager(nodes, {
      trackedOrigins: new Set([origin]),
    });
    const onA = vi.fn();
    graph.subscribeNode('a', onA);
    graph.moveNode('b', 'a');
    expect(graph.getNode('a')?.parentId).toBeNull();
    expect(graph.getNode('b')?.parentId).toBe('a');
    expect(onA).toHaveBeenCalledOnce();
    undo.undo();
    expect(graph.getNode('a')?.parentId).toBe('b');
    expect(graph.getNode('b')?.parentId).toBeNull();
    undo.redo();
    expect(graph.getRootIds()).toEqual(['a']);
    expect(undo.undoStack).toHaveLength(1);
    undo.destroy();
  });

  it('reads moves and recursive deletion from the current outer transaction', () => {
    const { graph } = peer();
    graph.addNode(frame('a'));
    graph.addNode(frame('b'));
    graph.addNode(frame('child'), 'a');
    graph.batchUpdate(() => {
      graph.moveNode('child', 'b');
      graph.removeNode('a');
      expect(graph.getNode('child')?.parentId).toBe('b');
      graph.removeNode('b');
      expect(graph.getNode('child')).toBeUndefined();
    });
    expect(graph.getAllNodes().size).toBe(0);
  });

  it('keeps projected parents, sibling references and component sharing on transform-only ticks', () => {
    const { graph, nodes } = peer();
    graph.addNode(frame('a'));
    graph.addNode(frame('b'));
    graph.moveNode('a', 'b');
    graph.moveNode('b', 'a');
    const rootIds = graph.getRootIds();
    const children = graph.getChildIds('a');
    const appearance = graph.getNode('a')?.components.appearance;
    const version = graph.getStructuralVersion();
    const scan = vi.spyOn(nodes, Symbol.iterator);
    graph.batchUpdate(() => {
      graph.updateComponent('a', 'transform', { x: 12 });
      expect(graph.getNode('a')?.parentId).toBeNull();
      expect(graph.getNodeLive('a')?.components.transform.x).toBe(12);
    });
    expect(scan).not.toHaveBeenCalled();
    scan.mockRestore();
    expect(graph.getRootIds()).toBe(rootIds);
    expect(graph.getChildIds('a')).toBe(children);
    expect(graph.getNode('a')?.components.appearance).toBe(appearance);
    expect(graph.getStructuralVersion()).toBe(version);
  });

  it('allocates nested insertion positions among effective roots and refreshes after a cycle cut', () => {
    const { graph, nodes } = peer();
    graph.addNode(frame('orphan'), 'missing');
    nodes.get('orphan')!.set(SYS_INDEX, 'aZ');
    graph.batchUpdate(() => {
      graph.addNode(frame('before'), null, 0);
      graph.addNode(frame('after'));
    });
    expect(graph.getRootIds()).toEqual(['before', 'orphan', 'after']);

    const other = peer();
    other.graph.addNode(frame('a'));
    other.graph.addNode(frame('b'));
    other.graph.moveNode('a', 'b');
    other.graph.batchUpdate(() => {
      other.graph.moveNode('b', 'a');
      other.graph.addNode(frame('first'), null, 0);
      other.graph.addNode(frame('last'));
    });
    expect(other.graph.getRootIds()).toEqual(['first', 'a', 'last']);
  });

  it('keeps full hierarchy updates pending across later transform batches until the consumer drains them', () => {
    const { graph } = peer();
    graph.addNode(frame('parent'));
    graph.addNode(frame('child'), 'parent');
    graph.getRecentNodeChanges();
    graph.updateComponent('child', 'transform', { x: 1 });
    graph.removeNodeOnly('parent');
    graph.updateComponent('child', 'transform', { x: 2 });
    const hierarchyChanges = graph.getRecentNodeChanges();
    expect(hierarchyChanges.get('child')?.touched).toBeUndefined();
    expect(hierarchyChanges.get('child')?.positionOnly).toBeUndefined();
    expect(new Set(hierarchyChanges.keys())).toEqual(
      new Set(['child', 'parent']),
    );
    graph.updateComponent('child', 'transform', { x: 3 });
    const positionChanges = graph.getRecentNodeChanges();
    expect(positionChanges.get('child')?.touched).toEqual(
      new Set(['transform']),
    );
    expect(positionChanges.get('child')?.positionOnly).toBe(true);
  });
});
