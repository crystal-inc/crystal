import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import {
  buildGeometryDependencyGraph,
  GEOMETRY_QUANTITIES,
  type GeometryQuantityRef,
} from '../../../src/systems/sceneGeometry/dependencyGraph';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The order the whole-scene task and edge vectors were defined by: a sort
 * through this comparator. The builder now emits that order directly, and
 * must agree with it on every tree.
 */
function referenceCompare(
  left: GeometryQuantityRef,
  right: GeometryQuantityRef,
  depth: ReadonlyMap<string, number>,
  order: ReadonlyMap<string, number>,
): number {
  const ordinal = (ref: GeometryQuantityRef) =>
    GEOMETRY_QUANTITIES.indexOf(ref.quantity);
  const bottomUp = (value: number) => value <= 2 || value >= 7;
  const l = ordinal(left);
  const r = ordinal(right);
  if (bottomUp(l) !== bottomUp(r)) return bottomUp(l) ? -1 : 1;
  const ld = depth.get(left.nodeId) ?? 0;
  const rd = depth.get(right.nodeId) ?? 0;
  return (
    (bottomUp(l) ? rd - ld : ld - rd) ||
    (order.get(left.nodeId) ?? 0) - (order.get(right.nodeId) ?? 0) ||
    compareCodeUnits(left.nodeId, right.nodeId) ||
    l - r
  );
}

type Kind = 'fixed' | 'flex' | 'hug' | 'rect' | 'text' | 'absolute';
const kind = fc.constantFrom<Kind>(
  'fixed',
  'flex',
  'hug',
  'rect',
  'text',
  'absolute',
);

it.prop([fc.array(fc.tuple(fc.nat(), kind), { minLength: 1, maxLength: 40 })])(
  'emits tasks and edges in the comparator order for any tree',
  (spec) => {
    const graph = createStandaloneSceneGraph();
    const containers: string[] = [];
    spec.forEach(([parentPick, nodeKind], index) => {
      const id = `n${index}`;
      const parentId =
        containers.length === 0 || parentPick % 4 === 0
          ? undefined
          : containers[parentPick % containers.length];
      const container =
        nodeKind === 'fixed' || nodeKind === 'flex' || nodeKind === 'hug';
      const node = createNode(
        nodeKind === 'text' ? 'text' : container ? 'frame' : 'rect',
        {
          ...(nodeKind === 'flex'
            ? {
                children: {
                  clipContent: false,
                  flexLayout: DEFAULT_FLEX_LAYOUT,
                },
              }
            : nodeKind === 'hug'
              ? {
                  children: {
                    clipContent: false,
                    flexLayout: {
                      ...DEFAULT_FLEX_LAYOUT,
                      sizing: { horizontal: 'hug', vertical: 'hug' },
                    },
                  },
                }
              : {}),
          ...(nodeKind === 'absolute'
            ? {
                layoutChild: {
                  ...DEFAULT_FLEX_ITEM_LAYOUT,
                  participation: 'absolute',
                },
              }
            : {}),
        },
      );
      node.id = id;
      graph.addNode(node, parentId);
      if (container) containers.push(id);
    });

    const built = buildGeometryDependencyGraph(
      graphGeometryRead(graph),
      compareCodeUnits,
    );
    const depth = built.depthByNodeId;
    const order = built.documentOrderByNodeId;
    const expectedTasks = [...depth.keys()]
      .flatMap((nodeId) =>
        GEOMETRY_QUANTITIES.map((quantity) => ({ nodeId, quantity })),
      )
      .sort((a, b) => referenceCompare(a, b, depth, order));
    expect(built.tasks).toEqual(expectedTasks);
    const expectedEdges = [...built.edges].sort(
      (a, b) =>
        referenceCompare(a.from, b.from, depth, order) ||
        referenceCompare(a.to, b.to, depth, order) ||
        compareCodeUnits(a.reason, b.reason),
    );
    expect(built.edges).toEqual(expectedEdges);
  },
);
