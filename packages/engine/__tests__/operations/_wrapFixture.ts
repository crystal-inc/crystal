import * as Y from 'yjs';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';

export function fixture(clientID?: number) {
  const doc = new Y.Doc();
  if (clientID !== undefined) doc.clientID = clientID;
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const origin = Symbol('prepared-wrap');
  const graph = new SceneGraph(doc, nodes, origin);
  const a = createNode('rect', {
    transform: { x: 100, y: 20, width: 20, height: 20, rotation: 0 },
  });
  const b = createNode('rect', {
    transform: { x: 200, y: 20, width: 20, height: 20, rotation: 0 },
  });
  a.id = 'a';
  b.id = 'b';
  graph.addNode(a);
  graph.addNode(b);
  return {
    doc,
    nodes,
    origin,
    graph,
    dispose() {
      graph.destroy();
      doc.destroy();
    },
  };
}

export function nestedFixture() {
  const f = fixture();
  const parents: [string, string | null][] = [
    ['root', null],
    ['parent', 'root'],
    ['other', 'root'],
  ];
  for (const [id, parentId] of parents) {
    const node = createNode('frame', {
      transform: {
        x: 13,
        y: -7,
        width: 300,
        height: 200,
        rotation: 27,
        skew: 11,
      },
    });
    node.id = id;
    f.graph.addNode(node, parentId);
  }
  f.graph.moveNode('a', 'parent');
  f.graph.moveNode('b', 'parent');
  return f;
}

export function wrapSnapshot(graph: SceneGraph, wrapperId: string) {
  const remap = (id: string | null) => (id === wrapperId ? '$wrapper' : id);
  return {
    roots: graph.getRootIds().map(remap),
    nodes: [...graph.getAllNodes()].map(([id, node]) => [
      remap(id),
      { ...node, id: remap(node.id), parentId: remap(node.parentId) },
      graph.getChildIds(id).map(remap),
    ]),
  };
}
