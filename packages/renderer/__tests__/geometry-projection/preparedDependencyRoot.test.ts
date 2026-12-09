import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { describe, expect, it } from 'vitest';
import {
  GEOMETRY_QUANTITIES,
  GeometryDependencyForest,
  PreparedDependencyRoot,
  forEachOutgoingEdge,
  type GeometryDependencyIndex,
} from '../../src/systems/sceneGeometry/dependencyGraph';
import { graphGeometryRead } from '../../src/systems/sceneGeometry/readPlan';

/** A page root holding nested Flex, text, an absolute child and plain frames. */
function buildPage(graph: SceneGraph, rootId: string, width: number): void {
  const root = createNode('frame', {
    children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
  });
  root.id = rootId;
  graph.addNode(root);
  for (let column = 0; column < width; column += 1) {
    const frame = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout:
          column % 2 === 0
            ? { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' }
            : DEFAULT_FLEX_LAYOUT,
      },
      layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
    });
    frame.id = `${rootId}-c${column}`;
    graph.addNode(frame, rootId);
    for (let row = 0; row < 6; row += 1) {
      const child =
        row % 3 === 0
          ? createNode('text', { layoutChild: DEFAULT_FLEX_ITEM_LAYOUT })
          : row % 3 === 1
            ? createNode('rect', {
                layoutChild: {
                  ...DEFAULT_FLEX_ITEM_LAYOUT,
                  participation: 'absolute',
                },
              })
            : createNode('frame', {
                children: { clipContent: false },
                layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
              });
      child.id = `${rootId}-c${column}-r${row}`;
      graph.addNode(child, frame.id);
    }
  }
}

function edgesOf(index: GeometryDependencyIndex): string[] {
  const out: string[] = [];
  for (const nodeId of index.depthByNodeId.keys())
    for (const quantity of GEOMETRY_QUANTITIES)
      forEachOutgoingEdge(index, { nodeId, quantity }, (edge) =>
        out.push(
          `${edge.from.nodeId}:${edge.from.quantity}>${edge.to.nodeId}:${edge.to.quantity}:${edge.reason}:${edge.backEdge}`,
        ),
      );
  return out.sort();
}

function snapshot(forest: GeometryDependencyForest) {
  const { index } = forest;
  return {
    depth: [...index.depthByNodeId].sort(),
    order: [...index.documentOrderByNodeId].sort(),
    signatures: [...index.edgeSignatureByNodeId!].sort(),
    edges: edgesOf(index),
  };
}

/** Index `rootId` ahead, a few nodes per step, as a landing does. */
function prepare(graph: SceneGraph, rootId: string): PreparedDependencyRoot {
  const prepared = new PreparedDependencyRoot(rootId);
  let steps = 0;
  // A spent deadline: every step still makes progress.
  while (!prepared.step(graphGeometryRead(graph), 0)) steps += 1;
  expect(steps).toBeGreaterThan(1);
  return prepared;
}

describe('a page root indexed ahead', () => {
  it('survives nonstructural changes and installs exactly what a fresh index builds', () => {
    const graph = createStandaloneSceneGraph();
    try {
      buildPage(graph, 'a', 3);
      const ordinary = GeometryDependencyForest.build(graphGeometryRead(graph));
      const ahead = GeometryDependencyForest.build(graphGeometryRead(graph));
      buildPage(graph, 'b', 12);
      const prepared = prepare(graph, 'b');
      const read = graphGeometryRead(graph);

      expect(prepared.stands(read)).toBe(true);
      graph.updateNode('b', { name: 'Renamed' });
      graph.updateComponent('b-c1', 'transform', { x: 40 });
      prepared.touch('b', null);
      prepared.touch('b-c1', 'b');
      expect(prepared.stands(read)).toBe(true);

      ordinary.replaceRoots(read, ['b']);
      ahead.replaceRoots(read, ['b'], (rootId) =>
        rootId === 'b' ? prepared : undefined,
      );
      expect(snapshot(ahead)).toEqual(snapshot(ordinary));
      expect(prepared.stands(read)).toBe(false);
    } finally {
      graph.destroy();
    }
  });

  it('rejects a fresh prepared index after each structural change', () => {
    const changes = [
      [
        'a child arrives',
        (graph: SceneGraph) => {
          const node = createNode('rect', {
            layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
          });
          node.id = 'new';
          graph.addNode(node, 'b-c1');
          return ['new'];
        },
      ],
      [
        'siblings reorder',
        (graph: SceneGraph) => {
          graph.moveNode('b-c1-r2', 'b-c1', 0);
          return ['b-c1-r2'];
        },
      ],
      [
        'a child moves',
        (graph: SceneGraph) => {
          graph.moveNode('b-c1-r2', 'b-c2');
          return ['b-c1-r2'];
        },
      ],
      [
        'a container changes direction',
        (graph: SceneGraph) => {
          // An odd column runs horizontally.
          graph.updateComponent('b-c1', 'children', {
            clipContent: false,
            flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'vertical' },
          });
          return ['b-c1'];
        },
      ],
      [
        'a child leaves the flow',
        (graph: SceneGraph) => {
          graph.updateComponent('b-c1-r0', 'layoutChild', {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          });
          return ['b-c1-r0'];
        },
      ],
      [
        'a child leaves',
        (graph: SceneGraph) => {
          graph.removeNode('b-c1-r5');
          return ['b-c1-r5'];
        },
      ],
    ] as const;
    const graph = createStandaloneSceneGraph();
    try {
      buildPage(graph, 'b', 12);
      const read = graphGeometryRead(graph);
      for (const [label, change] of changes) {
        const prepared = prepare(graph, 'b');
        expect.soft(prepared.stands(read), `before ${label}`).toBe(true);
        const parents = new Map(
          [...graph.getAllNodes()].map(([id, node]) => [id, node.parentId]),
        );
        for (const id of change(graph))
          prepared.touch(id, graph.getNode(id)?.parentId ?? parents.get(id));
        expect.soft(prepared.stands(read), label).toBe(false);
      }
    } finally {
      graph.destroy();
    }
  });
});
