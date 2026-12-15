import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { boundsFromPoints } from '@repo/engine/geometry';
import type { Bounds } from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import {
  alignNodes,
  distributeNodes,
  type AlignAnchor,
  type AlignAxis,
} from '@repo/engine/operations';
import type { SceneGraphLike } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { worldCorners } from '../_worldPlacement';

/**
 * Align and distribute measure the selection in WORLD space and must move each
 * layer by a WORLD offset, whatever chain of (translated, rotated) frames it
 * sits in. The expected values come from `worldCorners`, the composed chain,
 * never from the operation's own helpers.
 */

const TOLERANCE = 1e-6;

const frameArb = fc.record({
  x: fc.integer({ min: -400, max: 400 }),
  y: fc.integer({ min: -400, max: 400 }),
  width: fc.integer({ min: 20, max: 400 }),
  height: fc.integer({ min: 20, max: 400 }),
  rotation: fc.oneof(fc.constant(0), fc.integer({ min: -179, max: 179 })),
});

const layerArb = fc.record({
  ancestors: fc.array(frameArb, { maxLength: 2 }),
  x: fc.integer({ min: -300, max: 300 }),
  y: fc.integer({ min: -300, max: 300 }),
  width: fc.integer({ min: 1, max: 200 }),
  height: fc.integer({ min: 1, max: 200 }),
  rotation: fc.oneof(fc.constant(0), fc.integer({ min: -179, max: 179 })),
});

type LayerSpec = typeof layerArb extends fc.Arbitrary<infer T> ? T : never;

/** Each layer gets its own ancestor chain, so no selected layer contains another. */
function build(layers: readonly LayerSpec[]): {
  graph: SceneGraphLike;
  ids: string[];
} {
  const graph = createStandaloneSceneGraph();
  const ids: string[] = [];
  layers.forEach((layer, index) => {
    let parentId: string | null = null;
    layer.ancestors.forEach((frame, depth) => {
      const node = {
        ...createNode('frame', { transform: { ...frame } }),
        id: `f${index}-${depth}`,
      };
      graph.addNode(node, parentId);
      parentId = node.id;
    });
    const { ancestors: _ancestors, ...transform } = layer;
    const node = {
      ...createNode('rect', { transform }),
      id: `n${index}`,
    };
    graph.addNode(node, parentId);
    ids.push(node.id);
  });
  return { graph, ids };
}

function visualBounds(graph: SceneGraphLike, id: string): Bounds {
  return boundsFromPoints(worldCorners(graph, id));
}

function union(graph: SceneGraphLike, ids: readonly string[]): Bounds {
  return boundsFromPoints(ids.flatMap((id) => worldCorners(graph, id)));
}

function apply(
  graph: SceneGraphLike,
  updates: ReadonlyMap<string, { x?: number; y?: number }>,
): void {
  for (const [id, partial] of updates) {
    graph.updateComponent(id, 'transform', partial, {
      preserveFractionalTransform: true,
    });
  }
}

const start = (b: Bounds, axis: AlignAxis) =>
  axis === 'horizontal' ? b.x : b.y;
const size = (b: Bounds, axis: AlignAxis) =>
  axis === 'horizontal' ? b.width : b.height;
const cross = (axis: AlignAxis): AlignAxis =>
  axis === 'horizontal' ? 'vertical' : 'horizontal';

describe('alignNodes invariants', () => {
  it.prop([
    fc.array(layerArb, { minLength: 2, maxLength: 5 }),
    fc.constantFrom<AlignAxis>('horizontal', 'vertical'),
    fc.constantFrom<AlignAnchor>('start', 'center', 'end'),
  ])(
    'puts every layer’s visual edge or centre on the selection’s, in world space',
    (layers, axis, anchor) => {
      const { graph, ids } = build(layers);
      const selection = union(graph, ids);
      const before = new Map(ids.map((id) => [id, visualBounds(graph, id)]));
      const rotations = new Map(
        ids.map((id) => [id, graph.getNode(id)!.components.transform.rotation]),
      );

      apply(graph, alignNodes(graph, ids, axis, anchor));

      const target =
        anchor === 'start'
          ? start(selection, axis)
          : anchor === 'end'
            ? start(selection, axis) + size(selection, axis)
            : start(selection, axis) + size(selection, axis) / 2;
      for (const id of ids) {
        const after = visualBounds(graph, id);
        const edge =
          anchor === 'start'
            ? start(after, axis)
            : anchor === 'end'
              ? start(after, axis) + size(after, axis)
              : start(after, axis) + size(after, axis) / 2;
        expect(Math.abs(edge - target)).toBeLessThanOrEqual(TOLERANCE);
        // The other axis does not move, and the layer does not turn.
        const other = cross(axis);
        expect(
          Math.abs(start(after, other) - start(before.get(id)!, other)),
        ).toBeLessThanOrEqual(TOLERANCE);
        expect(graph.getNode(id)!.components.transform.rotation).toBe(
          rotations.get(id),
        );
      }
    },
  );
});

describe('distributeNodes invariants', () => {
  it.prop([
    fc.array(layerArb, { minLength: 3, maxLength: 6 }),
    fc.constantFrom<AlignAxis>('horizontal', 'vertical'),
  ])(
    'keeps the outer layers and leaves equal world gaps between visual bounds',
    (layers, axis) => {
      const { graph, ids } = build(layers);
      const order = [...ids].sort(
        (a, b) =>
          start(visualBounds(graph, a), axis) -
          start(visualBounds(graph, b), axis),
      );
      const before = new Map(ids.map((id) => [id, visualBounds(graph, id)]));
      const first = before.get(order[0]!)!;
      const last = before.get(order[order.length - 1]!)!;
      const span = start(last, axis) + size(last, axis) - start(first, axis);
      const sizes = ids.reduce((s, id) => s + size(before.get(id)!, axis), 0);
      fc.pre(span - sizes > 0);

      apply(graph, distributeNodes(graph, ids, axis));

      const after = order.map((id) => visualBounds(graph, id));
      expect(start(after[0]!, axis)).toBeCloseTo(start(first, axis), 6);
      expect(start(after[after.length - 1]!, axis)).toBeCloseTo(
        start(last, axis),
        6,
      );
      const gaps = after
        .slice(1)
        .map(
          (b, i) =>
            start(b, axis) - (start(after[i]!, axis) + size(after[i]!, axis)),
        );
      for (const gap of gaps) {
        expect(Math.abs(gap - gaps[0]!)).toBeLessThanOrEqual(TOLERANCE);
      }
      for (const id of ids) {
        const other = cross(axis);
        expect(
          Math.abs(
            start(visualBounds(graph, id), other) -
              start(before.get(id)!, other),
          ),
        ).toBeLessThanOrEqual(TOLERANCE);
      }
    },
  );
});
