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

import type {
  ArrowheadComponent,
  BaseNode,
  ImageComponent,
  PathComponent,
} from '@repo/engine/nodes';
import { createNode } from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { BlendMode, Effect, Fill, Paint, RGBA, Stroke } from '@repo/paint';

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

// ---------------------------------------------------------------------------
// v2 arbitraries — every serializable kind + full paint sections
// ---------------------------------------------------------------------------
//
// The v2 boundary serializes EVERY node type except `text` (skipped wholesale,
// subtree included), with multi-paint fills/strokes, effects, points, paths
// and image refs. These arbitraries cover that space; `text` IS generated so
// the invariant exercises the subtree-skip.

const rgbaArb: fc.Arbitrary<RGBA> = fc.record({
  r: channel,
  g: channel,
  b: channel,
  a: unit01,
});

/** A sampling of blend modes (incl. 'normal', which containers map to
 * pass-through on the CORE byte). */
const blendModeArb: fc.Arbitrary<BlendMode> = fc.constantFrom(
  'normal',
  'multiply',
  'screen',
  'darken',
  'luminosity',
);

const stopsArb = fc.array(fc.record({ position: unit01, color: rgbaArb }), { maxLength: 3 });

const paintArb: fc.Arbitrary<Paint> = fc.oneof(
  fc.record({ type: fc.constant('solid' as const), color: rgbaArb }),
  fc.record({ type: fc.constant('linear-gradient' as const), stops: stopsArb, angle: finiteCoord }),
  fc.record({
    type: fc.constant('radial-gradient' as const),
    stops: stopsArb,
    center: fc.record({ x: unit01, y: unit01 }),
    radius: fc.record({ x: unit01, y: unit01 }),
  }),
  fc.record({
    type: fc.constant('angular-gradient' as const),
    stops: stopsArb,
    center: fc.record({ x: unit01, y: unit01 }),
    angle: finiteCoord,
  }),
  fc.record({
    type: fc.constant('diamond-gradient' as const),
    stops: stopsArb,
    center: fc.record({ x: unit01, y: unit01 }),
    radius: fc.record({ x: unit01, y: unit01 }),
  }),
);

const fillArb: fc.Arbitrary<Fill> = fc.record(
  {
    paint: paintArb,
    opacity: unit01,
    visible: fc.boolean(),
    blendMode: blendModeArb,
  },
  { requiredKeys: ['paint', 'opacity', 'visible'] },
);

const strokeArb: fc.Arbitrary<Stroke> = fc.record(
  {
    paint: paintArb,
    width: dimension,
    opacity: unit01,
    position: fc.constantFrom('center' as const, 'inside' as const, 'outside' as const),
    visible: fc.boolean(),
    blendMode: blendModeArb,
  },
  { requiredKeys: ['paint', 'width', 'opacity', 'position', 'visible'] },
);

const effectArb: fc.Arbitrary<Effect> = fc.record(
  {
    type: fc.constantFrom(
      'dropShadow' as const,
      'innerShadow' as const,
      'blur' as const,
      'backgroundBlur' as const,
    ),
    visible: fc.boolean(),
    color: rgbaArb,
    offset: fc.record({ x: finiteCoord, y: finiteCoord }),
    radius: dimension,
    spread: finiteCoord,
  },
  { requiredKeys: ['type', 'visible', 'radius'] },
);

const pointArb = fc.tuple(finiteCoord, finiteCoord) as fc.Arbitrary<[number, number]>;

const arrowheadsArb: fc.Arbitrary<ArrowheadComponent> = fc.record({
  startArrowhead: fc.constantFrom('none' as const, 'arrow' as const, 'circle' as const),
  endArrowhead: fc.constantFrom('none' as const, 'arrow' as const, 'circle' as const),
});

const vertexArb = fc.record({
  x: finiteCoord,
  y: finiteCoord,
  handleIn: fc.option(fc.record({ x: finiteCoord, y: finiteCoord }), { nil: null }),
  handleOut: fc.option(fc.record({ x: finiteCoord, y: finiteCoord }), { nil: null }),
  vertexType: fc.constantFrom(
    'straight' as const,
    'mirrored' as const,
    'asymmetric' as const,
    'disconnected' as const,
  ),
});

const pathArb: fc.Arbitrary<PathComponent> = fc.record({
  fillRule: fc.constantFrom('nonzero' as const, 'evenodd' as const),
  subPaths: fc.array(
    fc.record({ closed: fc.boolean(), vertices: fc.array(vertexArb, { maxLength: 3 }) }),
    { maxLength: 2 },
  ),
});

/** Small src pool so the serializer's asset-id interning DEDUPE is exercised. */
const imageArb: fc.Arbitrary<ImageComponent> = fc.record({
  src: fc.constantFrom('asset://a.png', 'asset://b.png', 'asset://c.png'),
  fit: fc.constantFrom('fill' as const, 'contain' as const, 'cover' as const),
});

/** Every kind the v2 wire speaks, PLUS 'text' (skipped by the serializer). */
export type NodeKindV2 =
  | 'rect'
  | 'frame'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'path'
  | 'slice'
  | 'section'
  | 'image'
  | 'text';

/** Spec for one generated v2 node — the recursive tree is built from these. */
export interface NodeSpecV2 {
  kind: NodeKindV2;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  clipContent: boolean;
  flipHorizontal: boolean;
  blendMode: BlendMode;
  fills: Fill[];
  strokes: Stroke[];
  effects: Effect[];
  /** line / arrow kinds only. */
  points: [number, number][];
  arrowheads: ArrowheadComponent;
  /** path kind only. */
  path: PathComponent;
  /** image kind only. */
  image: ImageComponent;
  cornerRadius: number | [number, number, number, number] | null;
  cornerSmoothing: number | null;
  children: NodeSpecV2[];
}

function nodeSpecV2(depth: number): fc.Arbitrary<NodeSpecV2> {
  const childArb: fc.Arbitrary<NodeSpecV2[]> =
    depth <= 0
      ? fc.constant([])
      : fc.array(
          fc.constant(null).chain(() => nodeSpecV2(depth - 1)),
          { maxLength: 3 },
        );

  return fc.record({
    kind: fc.constantFrom<NodeKindV2>(
      'rect',
      'frame',
      'ellipse',
      'line',
      'arrow',
      'path',
      'slice',
      'section',
      'image',
      'text',
    ),
    x: finiteCoord,
    y: finiteCoord,
    w: dimension,
    h: dimension,
    rotation: finiteCoord,
    opacity: unit01,
    visible: fc.boolean(),
    clipContent: fc.boolean(),
    flipHorizontal: fc.boolean(),
    blendMode: blendModeArb,
    fills: fc.array(fillArb, { maxLength: 3 }),
    strokes: fc.array(strokeArb, { maxLength: 2 }),
    effects: fc.array(effectArb, { maxLength: 2 }),
    points: fc.array(pointArb, { maxLength: 3 }),
    arrowheads: arrowheadsArb,
    path: pathArb,
    image: imageArb,
    cornerRadius: fc.option(
      fc.oneof(dimension, fc.tuple(dimension, dimension, dimension, dimension)),
      { nil: null },
    ),
    cornerSmoothing: fc.option(unit01, { nil: null }),
    children: childArb,
  });
}

/** A forest of v2 node specs (the top-level roots). */
export const nodeForestV2Arb: fc.Arbitrary<NodeSpecV2[]> = fc.array(nodeSpecV2(2), {
  maxLength: 3,
});

/** Materialize a `NodeSpecV2` into a `BaseNode` (no children — added separately). */
function specToNodeV2(spec: NodeSpecV2): BaseNode {
  const init: Parameters<typeof createNode>[1] = {
    transform: {
      x: spec.x,
      y: spec.y,
      width: spec.w,
      height: spec.h,
      rotation: spec.rotation,
      flipHorizontal: spec.flipHorizontal,
    },
    appearance: { visible: spec.visible, opacity: spec.opacity, blendMode: spec.blendMode },
  };
  if (spec.kind === 'text') {
    // Text rides on factory defaults — the serializer skips the subtree anyway.
    return createNode('text', init);
  }
  if (spec.kind === 'frame' || spec.kind === 'section') {
    init.children = { clipContent: spec.clipContent };
  }
  init.fills = { fills: spec.fills };
  init.strokes = { strokes: spec.strokes };
  init.effects = { effects: spec.effects };
  if (spec.kind === 'line' || spec.kind === 'arrow') {
    init.points = { points: spec.points };
    init.arrowheads = spec.arrowheads;
  }
  if (spec.kind === 'path') {
    init.path = spec.path;
  }
  if (spec.kind === 'image') {
    init.image = spec.image;
  }
  if (spec.cornerRadius !== null) {
    init.cornerRadius = { cornerRadius: spec.cornerRadius };
  }
  if (spec.cornerSmoothing !== null) {
    init.cornerSmoothing = { cornerSmoothing: spec.cornerSmoothing };
  }
  return createNode(spec.kind, init);
}

/** Build a populated SceneGraph from a forest of v2 specs (parents-first). */
export function buildGraphFromForestV2(forest: readonly NodeSpecV2[]): SceneGraph {
  const graph = createStandaloneSceneGraph();
  const addSpec = (spec: NodeSpecV2, parentId: string | null): void => {
    const node = specToNodeV2(spec);
    graph.addNode(node, parentId);
    for (const child of spec.children) addSpec(child, node.id);
  };
  for (const root of forest) addSpec(root, null);
  return graph;
}
