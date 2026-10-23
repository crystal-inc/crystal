import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  SceneGraph,
  SYS_INDEX,
  SYS_PARENT_ID,
  SYS_PLACEMENT,
  readHierarchyPlacement,
} from '../../src/scene';
import { createTestNode } from '../../src/testing';

function graphOn(doc: Y.Doc): SceneGraph {
  return new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {
    kind: 'test',
  });
}

function node(id: string, type: 'frame' | 'rect' = 'rect') {
  return { ...createTestNode(type), id };
}

function yNodeOf(doc: Y.Doc, id: string): Y.Map<unknown> {
  return doc.getMap<Y.Map<unknown>>('nodes').get(id)!;
}

/** Child ids of every parent plus every node's parent: the full hierarchy. */
function hierarchyOf(graph: SceneGraph) {
  const parents = new Map<string, string | null>();
  const children = new Map<string | null, readonly string[]>();
  children.set(null, graph.getChildIds(null));
  for (const [id, n] of graph.getAllNodes()) {
    parents.set(id, n.parentId);
    children.set(id, graph.getChildIds(id));
  }
  return { parents, children };
}

describe('hierarchy placement — one value per node', () => {
  it('addNode, moveNode and reorderChildren write the composite with the legacy pair', () => {
    const doc = new Y.Doc();
    const graph = graphOn(doc);
    graph.addNode(node('a', 'frame'));
    graph.addNode(node('b', 'frame'));
    graph.addNode(node('x'), 'a');
    graph.addNode(node('y'), 'a');

    const agree = (id: string) => {
      const yNode = yNodeOf(doc, id);
      expect(yNode.get(SYS_PLACEMENT)).toEqual({
        parentId: yNode.get(SYS_PARENT_ID),
        index: yNode.get(SYS_INDEX),
      });
    };
    for (const id of ['a', 'b', 'x', 'y']) agree(id);

    graph.moveNode('x', 'b');
    agree('x');
    expect(readHierarchyPlacement(yNodeOf(doc, 'x')).parentId).toBe('b');

    graph.moveNode('x', 'a', 0);
    graph.reorderChildren('a', ['y', 'x']);
    agree('x');
    agree('y');
    expect(graph.getChildIds('a')).toEqual(['y', 'x']);
  });

  it('a document without the composite reads exactly as before', () => {
    const source = new Y.Doc();
    const graph = graphOn(source);
    graph.addNode(node('a', 'frame'));
    graph.addNode(node('x'), 'a');
    graph.addNode(node('y'), 'a');
    graph.addNode(node('z'));
    graph.reorderChildren('a', ['y', 'x']);

    const legacy = new Y.Doc();
    Y.applyUpdate(legacy, Y.encodeStateAsUpdate(source));
    legacy.transact(() => {
      for (const yNode of legacy.getMap<Y.Map<unknown>>('nodes').values())
        yNode.delete(SYS_PLACEMENT);
    });

    expect(hierarchyOf(graphOn(legacy))).toEqual(hierarchyOf(graph));
  });

  it('a later write by a writer that only knows the legacy pair wins over the composite', () => {
    const doc = new Y.Doc();
    const graph = graphOn(doc);
    graph.addNode(node('a', 'frame'));
    graph.addNode(node('b', 'frame'));
    graph.addNode(node('x'), 'a');

    // An older client's moveNode: the pair only, composite left stale.
    doc.transact(() => {
      const yNode = yNodeOf(doc, 'x');
      yNode.set(SYS_PARENT_ID, 'b');
      yNode.set(SYS_INDEX, 'a5');
    });

    expect(graph.getNode('x')?.parentId).toBe('b');
    expect(graph.getChildIds('b')).toEqual(['x']);
    expect(readHierarchyPlacement(yNodeOf(doc, 'x'))).toEqual({
      parentId: 'b',
      index: 'a5',
    });
    // A current client re-reading the same document agrees.
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(doc));
    expect(hierarchyOf(graphOn(reopened))).toEqual(hierarchyOf(graph));
  });

  it('a node that carries only the composite reads its placement from it', () => {
    const source = new Y.Doc();
    const graph = graphOn(source);
    graph.addNode(node('a', 'frame'));
    graph.addNode(node('x'), 'a');
    graph.addNode(node('y'), 'a');
    graph.reorderChildren('a', ['y', 'x']);

    const compositeOnly = new Y.Doc();
    Y.applyUpdate(compositeOnly, Y.encodeStateAsUpdate(source));
    compositeOnly.transact(() => {
      for (const yNode of compositeOnly
        .getMap<Y.Map<unknown>>('nodes')
        .values()) {
        yNode.delete(SYS_PARENT_ID);
        yNode.delete(SYS_INDEX);
      }
    });

    expect(hierarchyOf(graphOn(compositeOnly))).toEqual(hierarchyOf(graph));
  });

  it('a reorder racing a move resolves to one writer’s whole placement', () => {
    for (const [clientA, clientB] of [
      [1, 2],
      [2, 1],
    ]) {
      const base = new Y.Doc();
      const seed = graphOn(base);
      seed.addNode(node('p', 'frame'));
      seed.addNode(node('q', 'frame'));
      seed.addNode(node('x'), 'p');
      seed.addNode(node('y'), 'p');
      const update = Y.encodeStateAsUpdate(base);

      const a = new Y.Doc();
      a.clientID = clientA!;
      Y.applyUpdate(a, update);
      const b = new Y.Doc();
      b.clientID = clientB!;
      Y.applyUpdate(b, update);
      const graphA = graphOn(a);
      const graphB = graphOn(b);

      graphA.moveNode('x', 'q');
      graphB.reorderChildren('p', ['x', 'y']);
      const placedA = readHierarchyPlacement(yNodeOf(a, 'x'));
      const placedB = readHierarchyPlacement(yNodeOf(b, 'x'));

      Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
      Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
      const merged = readHierarchyPlacement(yNodeOf(a, 'x'));
      expect([placedA, placedB]).toContainEqual(merged);
      expect(readHierarchyPlacement(yNodeOf(b, 'x'))).toEqual(merged);
      expect(hierarchyOf(graphA)).toEqual(hierarchyOf(graphB));
    }
  });
});
