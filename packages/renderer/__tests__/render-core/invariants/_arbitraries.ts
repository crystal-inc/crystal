/**
 * fast-check arbitraries for the delta cross-language invariant suite.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec).
 *
 * Builds an arbitrary tree of `rect` / `frame` nodes — random transforms,
 * opacity/visibility, optional solid fill, optional corner radius — on a real
 * standalone `SceneGraph`. The tree shape is generated parents-first so each
 * node's parent already exists when it's added.
 */

import fc from 'fast-check';

import type { BaseNode } from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

/** A finite, f32-representable float so the round-trip is exact in both langs. */
const finiteCoord = fc.float({
  min: Math.fround(-1000),
  max: Math.fround(1000),
  noNaN: true,
  noDefaultInfinity: true,
});

const dimension = fc.float({
  min: Math.fround(0),
  max: Math.fround(2000),
  noNaN: true,
  noDefaultInfinity: true,
});

const unit01 = fc.float({
  min: Math.fround(0),
  max: Math.fround(1),
  noNaN: true,
  noDefaultInfinity: true,
});

const colorByte = fc.integer({ min: 0, max: 255 });

/** A normalized RGBA channel that lands cleanly on a byte (k/255). */
const channel = colorByte.map((b) => b / 255);

/** Spec for one generated node — the recursive tree is built from these. */
export interface NodeSpec {
  kind: 'rect' | 'frame';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  clipContent: boolean;
  fill: { r: number; g: number; b: number; a: number; opacity: number } | null;
  cornerRadius: number | [number, number, number, number] | null;
  children: NodeSpec[];
}

function nodeSpec(depth: number): fc.Arbitrary<NodeSpec> {
  const childArb: fc.Arbitrary<NodeSpec[]> =
    depth <= 0
      ? fc.constant([])
      : fc.array(
          fc.constant(null).chain(() => nodeSpec(depth - 1)),
          { maxLength: 3 },
        );

  return fc.record({
    kind: fc.constantFrom('rect' as const, 'frame' as const),
    x: finiteCoord,
    y: finiteCoord,
    w: dimension,
    h: dimension,
    rotation: finiteCoord,
    opacity: unit01,
    visible: fc.boolean(),
    clipContent: fc.boolean(),
    fill: fc.option(
      fc.record({
        r: channel,
        g: channel,
        b: channel,
        a: unit01,
        opacity: unit01,
      }),
      { nil: null },
    ),
    cornerRadius: fc.option(
      fc.oneof(
        dimension,
        fc.tuple(dimension, dimension, dimension, dimension),
      ),
      { nil: null },
    ),
    children: childArb,
  });
}

/** A forest of node specs (the top-level roots). */
export const nodeForestArb: fc.Arbitrary<NodeSpec[]> = fc.array(nodeSpec(3), {
  maxLength: 4,
});

/** Materialize a `NodeSpec` into a `BaseNode` (no children — added separately). */
function specToNode(spec: NodeSpec): BaseNode {
  const init: Parameters<typeof createNode>[1] = {
    transform: {
      x: spec.x,
      y: spec.y,
      width: spec.w,
      height: spec.h,
      rotation: spec.rotation,
    },
    appearance: { visible: spec.visible, opacity: spec.opacity },
  };
  if (spec.kind === 'frame') {
    init.children = { clipContent: spec.clipContent };
  }
  if (spec.fill !== null) {
    init.fills = {
      fills: [
        {
          paint: {
            type: 'solid',
            color: { r: spec.fill.r, g: spec.fill.g, b: spec.fill.b, a: spec.fill.a },
          },
          opacity: spec.fill.opacity,
          visible: true,
        },
      ],
    };
  }
  if (spec.cornerRadius !== null) {
    init.cornerRadius = { cornerRadius: spec.cornerRadius };
  }
  return createNode(spec.kind, init);
}

/** Build a populated SceneGraph from a forest of specs (parents-first adds). */
export function buildGraphFromForest(forest: readonly NodeSpec[]): SceneGraph {
  const graph = createStandaloneSceneGraph();
  const addSpec = (spec: NodeSpec, parentId: string | null): void => {
    const node = specToNode(spec);
    graph.addNode(node, parentId);
    for (const child of spec.children) addSpec(child, node.id);
  };
  for (const root of forest) addSpec(root, null);
  return graph;
}
