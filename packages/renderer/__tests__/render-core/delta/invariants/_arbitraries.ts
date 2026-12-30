/**
 * fast-check arbitraries for the delta cross-language invariant suite.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec).
 *
 * Builds an arbitrary tree of nodes of every serializable kind (random
 * transforms, opacity/visibility, paint sections, optional corner radius) on
 * a real standalone `SceneGraph`. The tree shape is generated parents-first so
 * each node's parent already exists when it's added.
 */

import { cornersFromTuple, perCornerValue, uniformValue } from '@repo/shared';
import fc from 'fast-check';

import type {
  EndpointComponent,
  BaseNode,
  ImageComponent,
  PathComponent,
} from '@repo/engine/nodes';
import { createNode, ENDPOINT_STYLES } from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type {
  BlendMode,
  Effect,
  Fill,
  ImageScaleMode,
  Paint,
  RGBA,
  Stroke,
} from '@repo/paint';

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

/**
 * A persistable skew, in degrees. Bounded strictly inside the engine's
 * `MAX_ABS_SKEW_DEG` (and away from it) because `createNode` validates the
 * field: at |skew| = 90 the two axes coincide and the local matrix stops being
 * invertible, so the model refuses to store it.
 */
const skewDeg = fc.float({
  min: Math.fround(-89),
  max: Math.fround(89),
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

// ---------------------------------------------------------------------------
// v2 arbitraries: every serializable kind + full paint sections
// ---------------------------------------------------------------------------
//
// The v2 boundary serializes EVERY node type (text included since phase 5),
// with multi-paint fills/strokes, effects, points, paths, image refs and text
// docs. These arbitraries cover that space; a `text` node rides on factory
// defaults (one empty paragraph) so the invariant exercises the text section.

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

const stopsArb = fc.array(
  fc.record({ id: fc.uuid(), position: unit01, color: rgbaArb }),
  { maxLength: 3 },
);

/** Optional 2×3 gradient transform: `undefined` (axis-aligned) or 6 finite
 *  floats, so the round-trip exercises BOTH the flag=0 and flag=1 wire paths. */
const gradientTransformArb = fc.option(
  fc.tuple(
    finiteCoord,
    finiteCoord,
    finiteCoord,
    finiteCoord,
    finiteCoord,
    finiteCoord,
  ),
  { nil: undefined },
);

const paintArb: fc.Arbitrary<Paint> = fc.oneof(
  fc.record({ type: fc.constant('solid' as const), color: rgbaArb }),
  fc.record({
    type: fc.constant('linear-gradient' as const),
    stops: stopsArb,
    angle: finiteCoord,
    transform: gradientTransformArb,
  }),
  fc.record({
    type: fc.constant('radial-gradient' as const),
    stops: stopsArb,
    center: fc.record({ x: unit01, y: unit01 }),
    radius: fc.record({ x: unit01, y: unit01 }),
    transform: gradientTransformArb,
  }),
  fc.record({
    type: fc.constant('angular-gradient' as const),
    stops: stopsArb,
    center: fc.record({ x: unit01, y: unit01 }),
    angle: finiteCoord,
    transform: gradientTransformArb,
  }),
  fc.record({
    type: fc.constant('diamond-gradient' as const),
    stops: stopsArb,
    center: fc.record({ x: unit01, y: unit01 }),
    radius: fc.record({ x: unit01, y: unit01 }),
    transform: gradientTransformArb,
  }),
  // Small hash pool exercises image-paint asset-id interning and dedupe.
  fc.record({
    type: fc.constant('image' as const),
    imageHash: fc.constantFrom('paint://a.png', 'paint://b.png'),
    scaleMode: fc.constantFrom(
      'fill',
      'fit',
      'crop',
      'tile',
    ) as fc.Arbitrary<ImageScaleMode>,
    scaling: fc.constantFrom('smooth' as const, 'pixelated' as const),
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
    // Per-side stroke is rect-only; the wire carries one scalar width, so the
    // round-trip corpus exercises uniform weights.
    weight: dimension.map(uniformValue),
    opacity: unit01,
    position: fc.constantFrom(
      'center' as const,
      'inside' as const,
      'outside' as const,
    ),
    visible: fc.boolean(),
    blendMode: blendModeArb,
    // Dash: an arbitrary interval array (incl. empty + odd counts: the wire
    // roundtrip must preserve whatever is written), cap, and phase.
    dashPattern: fc.array(dimension, { maxLength: 4 }),
    dashCap: fc.constantFrom(
      'butt' as const,
      'round' as const,
      'square' as const,
    ),
    dashOffset: finiteCoord,
  },
  { requiredKeys: ['paint', 'weight', 'opacity', 'position', 'visible'] },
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

const pointArb = fc.tuple(finiteCoord, finiteCoord) as fc.Arbitrary<
  [number, number]
>;

const endpointsArb: fc.Arbitrary<EndpointComponent> = fc.record({
  start: fc.constantFrom(...ENDPOINT_STYLES),
  end: fc.constantFrom(...ENDPOINT_STYLES),
});

const vertexArb = fc.record({
  x: finiteCoord,
  y: finiteCoord,
  handleIn: fc.option(fc.record({ x: finiteCoord, y: finiteCoord }), {
    nil: null,
  }),
  handleOut: fc.option(fc.record({ x: finiteCoord, y: finiteCoord }), {
    nil: null,
  }),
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
    fc.record({
      closed: fc.boolean(),
      vertices: fc.array(vertexArb, { maxLength: 3 }),
    }),
    { maxLength: 2 },
  ),
});

/** f32-lattice float in a modest range (fast-check's float() is 32-bit). */
const imageFloatArb = fc.float({ noNaN: true, noDefaultInfinity: true });

const imageAdjustmentsArb = fc.record({
  exposure: imageFloatArb,
  contrast: imageFloatArb,
  saturation: imageFloatArb,
  temperature: imageFloatArb,
  tint: imageFloatArb,
  highlights: imageFloatArb,
  shadows: imageFloatArb,
});

const cropTransformArb = fc.tuple(
  imageFloatArb,
  imageFloatArb,
  imageFloatArb,
  imageFloatArb,
  imageFloatArb,
  imageFloatArb,
) as fc.Arbitrary<[number, number, number, number, number, number]>;

/**
 * Small src pool so the serializer's asset-id interning DEDUPE is exercised.
 * fit spans all five modes (incl. the P3 `crop`/`tile`) and the optional
 * tone/crop/tile fields are `option`-nil so a plain image (all absent) and a
 * fully-loaded one both round-trip.
 */
const imageArb: fc.Arbitrary<ImageComponent> = fc.record({
  src: fc.constantFrom('asset://a.png', 'asset://b.png', 'asset://c.png'),
  fit: fc.constantFrom(
    'fill' as const,
    'contain' as const,
    'cover' as const,
    'crop' as const,
    'tile' as const,
  ),
  adjustments: fc.option(imageAdjustmentsArb, { nil: undefined }),
  cropTransform: fc.option(cropTransformArb, { nil: undefined }),
  tileScale: fc.option(imageFloatArb, { nil: undefined }),
  scaling: fc.option(fc.constantFrom('smooth' as const, 'pixelated' as const), {
    nil: undefined,
  }),
});

/** Every kind the v2 wire speaks, including 'text'. */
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

/** Spec for one generated v2 node: the recursive tree is built from these. */
export interface NodeSpecV2 {
  kind: NodeKindV2;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  skew: number;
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
  endpoints: EndpointComponent;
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
    skew: skewDeg,
    opacity: unit01,
    visible: fc.boolean(),
    clipContent: fc.boolean(),
    flipHorizontal: fc.boolean(),
    blendMode: blendModeArb,
    fills: fc.array(fillArb, { maxLength: 3 }),
    strokes: fc.array(strokeArb, { maxLength: 2 }),
    effects: fc.array(effectArb, { maxLength: 2 }),
    points: fc.array(pointArb, { maxLength: 3 }),
    endpoints: endpointsArb,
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
export const nodeForestV2Arb: fc.Arbitrary<NodeSpecV2[]> = fc.array(
  nodeSpecV2(2),
  {
    maxLength: 3,
  },
);

/** Materialize a `NodeSpecV2` into a `BaseNode` (no children: added separately). */
function specToNodeV2(spec: NodeSpecV2): BaseNode {
  const init: Parameters<typeof createNode>[1] = {
    transform: {
      x: spec.x,
      y: spec.y,
      width: spec.w,
      height: spec.h,
      rotation: spec.rotation,
      skew: spec.skew,
      flipHorizontal: spec.flipHorizontal,
    },
    appearance: {
      visible: spec.visible,
      opacity: spec.opacity,
      blendMode: spec.blendMode,
    },
  };
  if (spec.kind === 'text') {
    // Text rides on factory defaults (one empty paragraph): exercises the
    // container header + an empty-span paragraph through the text section.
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
    init.endpoints = spec.endpoints;
  }
  if (spec.kind === 'path') {
    init.path = spec.path;
  }
  if (spec.kind === 'image') {
    init.image = spec.image;
  }
  if (spec.cornerRadius !== null) {
    init.cornerRadius = {
      cornerRadius:
        typeof spec.cornerRadius === 'number'
          ? uniformValue(spec.cornerRadius)
          : perCornerValue(cornersFromTuple(spec.cornerRadius)),
    };
  }
  if (spec.cornerSmoothing !== null) {
    init.cornerSmoothing = { cornerSmoothing: spec.cornerSmoothing };
  }
  return createNode(spec.kind, init);
}

/** Build a populated SceneGraph from a forest of v2 specs (parents-first). */
export function buildGraphFromForestV2(
  forest: readonly NodeSpecV2[],
): SceneGraph {
  const graph = createStandaloneSceneGraph();
  addForestV2(graph, forest, null);
  return graph;
}

/** Add a forest of specs under `parentId` (parents first); the new root ids. */
export function addForestV2(
  graph: SceneGraph,
  forest: readonly NodeSpecV2[],
  parentId: string | null,
): string[] {
  const addSpec = (spec: NodeSpecV2, parent: string | null): string => {
    const node = specToNodeV2(spec);
    graph.addNode(node, parent);
    for (const child of spec.children) addSpec(child, node.id);
    return node.id;
  };
  return forest.map((root) => addSpec(root, parentId));
}
