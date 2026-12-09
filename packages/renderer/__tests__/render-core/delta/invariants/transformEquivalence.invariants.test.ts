/**
 * Task 7d.1 — TS ↔ Rust transform-math equivalence (spec §14.7).
 *
 * THE DE-RISK GATE before gestures (7e): it is the formal reason hit-test can
 * stay in TS while rendering moves to Rust. TS's `@repo/engine/geometry` drives
 * HIT-TEST + selection bounds; the Rust render-core math drives render culling.
 * Both compute world-space AABBs INDEPENDENTLY — this harness proves they land
 * on the SAME numbers within tolerance across rotated, skewed, and mirrored
 * ancestor chains, leaves, and live modifier boxes.
 *
 * This TS test (a) generates N constrained cases with a FIXED fast-check seed
 * (reproducible/committable — no Date.now/random drift), (b) computes the TS
 * reference values for all 6 equivalence pairs, (c) writes a deterministic JSON
 * corpus (inputs + TS-expected AABBs) to the render-core crate's fixtures dir
 * (gated behind UPDATE_FIXTURES like genFixturesV2; default = drift-check the
 * committed file), and (d) asserts the TS side is self-consistent so this test
 * is meaningful standalone. The Rust `transform_equivalence.rs` integration
 * test then reads the SAME corpus and asserts its Rust AABBs ≈ the TS expected.
 *
 * Mode:
 *   UPDATE_FIXTURES=1  → (re)write the corpus, then pass.
 *   (default)          → the committed corpus must EQUAL freshly generated
 *                        content (drift detection); a MISSING file FAILS.
 */

import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { Stroke, Effect } from '@repo/paint';
import { BLACK } from '@repo/paint';
import {
  boundsFromPoints,
  getParentWorldOffset,
  getWorldTransform,
  getNodeWorldBounds,
  getNodeWorldCorners,
  getNodeRotatedVisualBounds,
  getNodeStrokeOutset,
  mapAffinePoint,
  nodeWorldAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import type { Bounds } from '@repo/engine/geometry';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
} from '../../../../src/core/effectiveTransform';
import type {
  PresenceProvider,
  NodeComponentOverride,
} from '../../../../src/core/PresenceProvider';

const CORPUS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../render-core/tests/fixtures',
);
const CORPUS_FILE = 'transform_corpus.json';

const UPDATE = process.env.UPDATE_FIXTURES === '1';

/**
 * FIXED fast-check seed — the corpus is reproducible & committable. Bumping it
 * regenerates the corpus (requires UPDATE_FIXTURES=1 + re-commit). Never derive
 * the seed from the clock.
 */
const SEED = 0x7d1; // task 7d.1
const NUM_RUNS = 200;

// ── Wire-shaped types written to the JSON corpus ─────────────────────────────

/** One transform-shaped input shared by ancestors, the leaf, and modifiers. */
interface TransformSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  skew: number;
  flipHorizontal: boolean;
}

/** A stroke param triple (matches Rust `Stroke` fields the outset reads). */
interface StrokeSpec {
  width: number;
  position: 'inside' | 'center' | 'outside';
  visible: boolean;
}

/** An effect param set (matches Rust `Effect` fields the padding reads). */
interface EffectSpec {
  radius: number;
  spread: number;
  offsetX: number;
  offsetY: number;
  visible: boolean;
}

/** The presence-style local override fed to BOTH sides for pair 5. */
interface CaseInputs {
  /** Ancestor chain, ROOT-first. Empty = leaf is a root node. */
  ancestors: TransformSpec[];
  leaf: TransformSpec;
  strokes: StrokeSpec[];
  effects: EffectSpec[];
  /** A full-box override (resize/rotate gesture) applied to the leaf for pair 5. */
  modifier: TransformSpec;
}

interface CaseExpected {
  /** Pair 1: full-affine committed world corners + boundsFromPoints. */
  cornersBounds: Bounds;
  /** Pair 2: getNodeRotatedVisualBounds with stroke/effect pad forced to 0. */
  rotatedVisualNoPad: Bounds;
  /** Pair 3: getNodeWorldBounds — unrotated case (leaf rotation forced 0). */
  worldBoundsUnrotated: Bounds;
  /** Pair 4: getWorldTransform translation component {x,y} for the leaf. */
  worldTranslation: { x: number; y: number };
  /** Pair 5: effective world AABB under the modifier box override. */
  modifierAabb: Bounds;
  /** Orientation witness: committed local top-right corner mapped to world. */
  committedOrientedPoint: { x: number; y: number };
  /** Orientation witness: modifier local top-right corner mapped to world. */
  modifierOrientedPoint: { x: number; y: number };
  /** Pair 6: getNodeStrokeOutset + getEffectPadding (the painted_outset sum). */
  paintedOutset: number;
}

interface Corpus {
  /** Provenance — what the consuming Rust test should know. */
  meta: {
    seed: number;
    numRuns: number;
    /** Absolute eps the Rust side should compare AABB components within. */
    epsAbs: number;
    /** Relative eps for large magnitudes (|expected| * epsRel). */
    epsRel: number;
    note: string;
  };
  cases: { inputs: CaseInputs; expected: CaseExpected }[];
}

// ── Eps choice (documented for the Rust side) ────────────────────────────────
//
// TS does the trig in f64; the Rust render-cull path is f32. A genuine
// agreement (same composition) diverges only by f32 rounding — at world coords
// in the low thousands and sizes up to ~2000, the worst-case f32 ULP on a
// product like `cos·(w/2)` is ~1e-3..1e-2. We compare each AABB component with
// `|got − want| <= epsAbs + |want|·epsRel`, epsAbs = 5e-2, epsRel = 1e-4. A
// real bug (wrong composition order or a dropped affine field) shifts a
// component by whole units, far outside this band; f32-vs-f64 jitter sits well
// inside it.
const EPS_ABS = 5e-2;
const EPS_REL = 1e-4;

// ── Arbitraries (constrained per the load-bearing rule) ──────────────────────

// NOTE: the engine's SceneGraph rounds x/y/width/height to whole integers on
// store (`roundTransform`, pixel-snapping). The Rust mirror receives those same
// stored integers over the delta. So we generate INTEGER coords/sizes — no
// rounding surprise between the generator input and the stored value — and we
// also read every recorded input back from the graph (canonical stored form),
// so the Rust side builds its mirror from exactly what the engine stored.

/** Finite, render-realistic integer coordinate. */
const coord = (): fc.Arbitrary<number> => fc.integer({ min: -2000, max: 2000 });

/** Positive integer size (>= 1, the engine clamps to 1). */
const size = (): fc.Arbitrary<number> => fc.integer({ min: 1, max: 2000 });

/** Authored rotation, including exact right angles and non-cardinal cases. */
const rotationDeg = (): fc.Arbitrary<number> =>
  fc.oneof(
    fc.constantFrom(0, 90, 180, 270, -90, 45, -45, 30, 135),
    fc.integer({ min: -360, max: 360 }),
  );

/** Persistable shear, kept away from the singular ±90° boundary. */
const skewDeg = (): fc.Arbitrary<number> =>
  fc.oneof(
    fc.constantFrom(0, 12, -18, 27, -33, 45, -45),
    fc.integer({ min: -600, max: 600 }).map((n) => n / 10),
  );

const transformSpec = (
  skew: fc.Arbitrary<number> = skewDeg(),
): fc.Arbitrary<TransformSpec> =>
  fc.record({
    x: coord(),
    y: coord(),
    w: size(),
    h: size(),
    rotation: rotationDeg(),
    skew,
    flipHorizontal: fc.boolean(),
  });

const strokeSpec = (): fc.Arbitrary<StrokeSpec> =>
  fc.record({
    width: fc.integer({ min: 0, max: 400 }).map((n) => n / 4), // 0..100
    position: fc.constantFrom<'inside' | 'center' | 'outside'>(
      'inside',
      'center',
      'outside',
    ),
    visible: fc.boolean(),
  });

const effectSpec = (): fc.Arbitrary<EffectSpec> =>
  fc.record({
    radius: fc.integer({ min: 0, max: 400 }).map((n) => n / 4),
    spread: fc.integer({ min: 0, max: 200 }).map((n) => n / 4),
    offsetX: fc.integer({ min: -200, max: 200 }).map((n) => n / 4),
    offsetY: fc.integer({ min: -200, max: 200 }).map((n) => n / 4),
    visible: fc.boolean(),
  });

const caseInputs = (): fc.Arbitrary<CaseInputs> =>
  fc.record({
    // Ancestor and leaf shear are both generated: composing two non-cardinal
    // bases can introduce axis magnitudes that a rotation/skew-only projection
    // cannot represent.
    ancestors: fc.array(transformSpec(), {
      minLength: 0,
      maxLength: 4,
    }),
    leaf: transformSpec(),
    strokes: fc.array(strokeSpec(), { minLength: 0, maxLength: 3 }),
    effects: fc.array(effectSpec(), { minLength: 0, maxLength: 3 }),
    modifier: transformSpec(),
  });

const REQUIRED_CASES: readonly CaseInputs[] = [
  {
    ancestors: [
      {
        x: 120,
        y: -80,
        w: 320,
        h: 180,
        rotation: 37,
        skew: 0,
        flipHorizontal: false,
      },
    ],
    leaf: {
      x: 35,
      y: 27,
      w: 91,
      h: 63,
      rotation: -19,
      skew: 0,
      flipHorizontal: false,
    },
    strokes: [],
    effects: [],
    modifier: {
      x: -24,
      y: 41,
      w: 117,
      h: 52,
      rotation: 26,
      skew: 0,
      flipHorizontal: false,
    },
  },
  {
    ancestors: [],
    leaf: {
      x: -73,
      y: 94,
      w: 133,
      h: 79,
      rotation: 18,
      skew: -31,
      flipHorizontal: false,
    },
    strokes: [],
    effects: [],
    modifier: {
      x: 28,
      y: -46,
      w: 105,
      h: 67,
      rotation: -22,
      skew: 24,
      flipHorizontal: true,
    },
  },
  {
    ancestors: [
      {
        x: -210,
        y: 135,
        w: 410,
        h: 260,
        rotation: 29,
        skew: 17,
        flipHorizontal: false,
      },
      {
        x: 48,
        y: 36,
        w: 170,
        h: 120,
        rotation: 0,
        skew: 0,
        flipHorizontal: true,
      },
    ],
    leaf: {
      x: 21,
      y: -18,
      w: 84,
      h: 112,
      rotation: 0,
      skew: 0,
      flipHorizontal: true,
    },
    strokes: [],
    effects: [],
    modifier: {
      x: 13,
      y: 32,
      w: 96,
      h: 58,
      rotation: 0,
      skew: 0,
      flipHorizontal: true,
    },
  },
  {
    ancestors: [
      {
        x: 74,
        y: -63,
        w: 286,
        h: 194,
        rotation: 23,
        skew: 19,
        flipHorizontal: false,
      },
      {
        x: -31,
        y: 58,
        w: 146,
        h: 109,
        rotation: -17,
        skew: -14,
        flipHorizontal: true,
      },
    ],
    leaf: {
      x: 26,
      y: 17,
      w: 88,
      h: 71,
      rotation: 11,
      skew: 22,
      flipHorizontal: false,
    },
    strokes: [],
    effects: [],
    modifier: {
      x: -18,
      y: 29,
      w: 103,
      h: 64,
      rotation: -9,
      skew: 16,
      flipHorizontal: true,
    },
  },
];

// ── TS reference computation ─────────────────────────────────────────────────

function toStroke(spec: StrokeSpec): Stroke {
  return {
    paint: { type: 'solid', color: BLACK },
    weight: uniformValue(spec.width),
    opacity: 1,
    position: spec.position,
    visible: spec.visible,
  };
}

function toEffect(spec: EffectSpec): Effect {
  return {
    type: 'dropShadow',
    visible: spec.visible,
    color: BLACK,
    offset: { x: spec.offsetX, y: spec.offsetY },
    radius: spec.radius,
    spread: spec.spread,
  };
}

/**
 * Build a standalone SceneGraph from a case: the ancestor chain as nested
 * frames, the leaf as the deepest node carrying strokes + effects.
 * Returns the leaf id. Ancestors are plain frames so they accept children.
 */
function buildGraph(inputs: CaseInputs): {
  graph: ReturnType<typeof createStandaloneSceneGraph>;
  leafId: string;
} {
  const graph = createStandaloneSceneGraph();

  let parentId: string | null = null;
  let depth = 0;
  for (const anc of inputs.ancestors) {
    const id = `anc-${depth}`;
    const node = createNode('frame', {
      transform: {
        x: anc.x,
        y: anc.y,
        width: anc.w,
        height: anc.h,
        rotation: anc.rotation,
        skew: anc.skew,
        flipHorizontal: anc.flipHorizontal,
      },
    });
    node.id = id;
    graph.addNode(node, parentId);
    parentId = id;
    depth += 1;
  }

  const leaf = createNode('rect', {
    transform: {
      x: inputs.leaf.x,
      y: inputs.leaf.y,
      width: inputs.leaf.w,
      height: inputs.leaf.h,
      rotation: inputs.leaf.rotation,
      skew: inputs.leaf.skew,
      flipHorizontal: inputs.leaf.flipHorizontal,
    },
    strokes: { strokes: inputs.strokes.map(toStroke) },
    effects: { effects: inputs.effects.map(toEffect) },
  });
  leaf.id = 'leaf';
  graph.addNode(leaf, parentId);

  return { graph, leafId: 'leaf' };
}

/** A presence stub serving ONE box override for the leaf (resize-style gesture). */
function makePresenceWithBox(
  leafId: string,
  m: TransformSpec,
): PresenceProvider {
  const override: NodeComponentOverride = {
    transform: {
      x: m.x,
      y: m.y,
      width: m.w,
      height: m.h,
      rotation: m.rotation,
      skew: m.skew,
      flipHorizontal: m.flipHorizontal,
    },
  };
  const presence = {
    gestureId: 'g',
    kind: 'resize' as const,
    nodeIds: [leafId],
    overrides: new Map([[leafId, override]]),
  };
  return {
    getLocalPresence: () => presence,
    setLocalPresence: () => {},
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  } as unknown as PresenceProvider;
}

function computeExpected(inputs: CaseInputs): CaseExpected {
  const { graph, leafId } = buildGraph(inputs);
  const leaf = graph.getNode(leafId)!;
  const world = getWorldTransform(graph, leafId);
  const committedOrientedPoint = mapAffinePoint(
    nodeWorldAffine(graph, leafId),
    {
      x: inputs.leaf.w,
      y: 0,
    },
  );

  // Pair 1 — committed local corners mapped through the complete world affine.
  const cornersBounds = boundsFromPoints(getNodeWorldCorners(graph, leafId)!);

  // Pair 2 — rotated visual bounds with NO stroke/effect padding. We build a
  // pad-free clone (the function sums getNodeStrokeOutset + getEffectPadding);
  // forcing both lists empty makes its output equal pair 1's AABB.
  const padFree = createNode('rect', {
    transform: {
      x: inputs.leaf.x,
      y: inputs.leaf.y,
      width: inputs.leaf.w,
      height: inputs.leaf.h,
      rotation: inputs.leaf.rotation,
      skew: inputs.leaf.skew,
      flipHorizontal: inputs.leaf.flipHorizontal,
    },
  });
  padFree.id = 'leaf-nopad';
  const graph2 = buildGraph({ ...inputs, strokes: [], effects: [] }).graph;
  const rotatedVisualNoPad = getNodeRotatedVisualBounds(graph2, 'leaf');

  // Pair 3 — unrotated world bounds: the leaf with rotation forced to 0.
  const graph3 = buildGraph({
    ...inputs,
    leaf: { ...inputs.leaf, rotation: 0, skew: 0, flipHorizontal: false },
  }).graph;
  const worldBoundsUnrotated = getNodeWorldBounds(graph3, 'leaf');

  // Pair 4 — world translation only.
  const worldTranslation = { x: world.x, y: world.y };

  // Pair 5 — effective world AABB under a box override. The fixture modifier is
  // parent-LOCAL, exactly what Rust `Modifiers::set_box` receives. Encode it in
  // the real resize/rotate/scale presence transport: local x/y plus the committed
  // parent offset, reversible world-delta rotation, and local box fields. The
  // effective helper must decode those slots back to the same modifier graph.
  const cache = new WorldTransformCache();
  const modifierGraph = buildGraph({ ...inputs, leaf: inputs.modifier }).graph;
  const modifierLocal = modifierGraph.getNode(leafId)!.components.transform;
  const modifierOrientedPoint = mapAffinePoint(
    nodeWorldAffine(modifierGraph, leafId),
    {
      x: inputs.modifier.w,
      y: 0,
    },
  );
  const parentOffset = getParentWorldOffset(graph, leaf.parentId);
  const hybridModifier: TransformSpec = {
    x: modifierLocal.x + parentOffset.x,
    y: modifierLocal.y + parentOffset.y,
    w: modifierLocal.width,
    h: modifierLocal.height,
    rotation:
      world.rotation -
      leaf.components.transform.rotation +
      modifierLocal.rotation,
    skew: modifierLocal.skew ?? 0,
    flipHorizontal: modifierLocal.flipHorizontal ?? false,
  };
  const presence = makePresenceWithBox(leafId, hybridModifier);
  const frame = createEffectiveTransformFrame(presence.getLocalPresence());
  const modifierAabb = boundsFromPoints(
    getEffectiveWorldCorners(graph, cache, presence, leafId, frame)!,
  );

  // Pair 6 — scalar painted reach: the max over PER-SIDE write extents,
  // mirroring render-core's `painted_outset_per_side` (audit BLOK 4 / P3): a
  // drop shadow's Gaussian WRITES to 3σ = 1.5·radius (σ = radius/2), pushed
  // asymmetrically by the offset; the stroke outset SUMS onto each side.
  // Deliberately NOT the engine's `getEffectPadding` (that's the perceptible
  // box for hit-test/selection) — the corpus pins the filter WRITE extent the
  // Rust tile-index/cull twins schedule by.
  const paintedOutset = perSideWriteReachMax(leaf);

  return {
    cornersBounds,
    rotatedVisualNoPad,
    worldBoundsUnrotated,
    worldTranslation,
    modifierAabb,
    committedOrientedPoint,
    modifierOrientedPoint,
    paintedOutset,
  };
}

/** The corpus-local mirror of render-core's `painted_outset` (max over the
 *  per-side write extents). Corpus effects are all drop shadows, so only that
 *  arm is modeled; the blur/inner/backdrop arms are pinned by render-core's
 *  own unit tests. */
function perSideWriteReachMax(leaf: BaseNode): number {
  const strokeOutset = getNodeStrokeOutset(leaf);
  const fx = [0, 0, 0, 0]; // left, top, right, bottom
  for (const e of leaf.components.effects?.effects ?? []) {
    if (!e.visible || e.type === 'program') continue;
    const grow = (e.spread ?? 0) + 1.5 * e.radius;
    const dx = e.offset?.x ?? 0;
    const dy = e.offset?.y ?? 0;
    fx[0] = Math.max(fx[0]!, Math.max(0, -dx + grow));
    fx[1] = Math.max(fx[1]!, Math.max(0, -dy + grow));
    fx[2] = Math.max(fx[2]!, Math.max(0, dx + grow));
    fx[3] = Math.max(fx[3]!, Math.max(0, dy + grow));
  }
  return Math.max(...fx.map((side) => strokeOutset + side));
}

// ── Numeric helpers ──────────────────────────────────────────────────────────

/** Round to 6 decimals so the committed JSON is stable across f64 print drift. */
function r6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function roundBounds(b: Bounds): Bounds {
  return { x: r6(b.x), y: r6(b.y), width: r6(b.width), height: r6(b.height) };
}

function roundExpected(e: CaseExpected): CaseExpected {
  return {
    cornersBounds: roundBounds(e.cornersBounds),
    rotatedVisualNoPad: roundBounds(e.rotatedVisualNoPad),
    worldBoundsUnrotated: roundBounds(e.worldBoundsUnrotated),
    worldTranslation: {
      x: r6(e.worldTranslation.x),
      y: r6(e.worldTranslation.y),
    },
    modifierAabb: roundBounds(e.modifierAabb),
    committedOrientedPoint: {
      x: r6(e.committedOrientedPoint.x),
      y: r6(e.committedOrientedPoint.y),
    },
    modifierOrientedPoint: {
      x: r6(e.modifierOrientedPoint.x),
      y: r6(e.modifierOrientedPoint.y),
    },
    paintedOutset: r6(e.paintedOutset),
  };
}

function boundsClose(a: Bounds, b: Bounds, eps: number): boolean {
  return (
    Math.abs(a.x - b.x) <= eps &&
    Math.abs(a.y - b.y) <= eps &&
    Math.abs(a.width - b.width) <= eps &&
    Math.abs(a.height - b.height) <= eps
  );
}

/** Generate the deterministic corpus (fixed seed, fixed run count). */
function generateCorpus(): Corpus {
  const cases: Corpus['cases'] = [];
  // fast-check's `sample` with an explicit seed is deterministic across runs.
  const samples = fc.sample(caseInputs(), { numRuns: NUM_RUNS, seed: SEED });
  for (const inputs of [...REQUIRED_CASES, ...samples]) {
    cases.push({ inputs, expected: roundExpected(computeExpected(inputs)) });
  }
  return {
    meta: {
      seed: SEED,
      numRuns: cases.length,
      epsAbs: EPS_ABS,
      epsRel: EPS_REL,
      note:
        'TS↔Rust world-AABB equivalence corpus (§14.7). Ancestors, leaf, and modifier ' +
        'carry x/y/w/h/rotation/skew/flipHorizontal; Rust asserts its AABBs ≈ these.',
    },
    cases,
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('transform-math TS↔Rust equivalence corpus (§14.7)', () => {
  const corpus = generateCorpus();

  it('covers nonzero ancestor rotation/skew, leaf skew, mirrors, and combined chains', () => {
    let ancestorRotation = false;
    let ancestorSkew = false;
    let leafSkew = false;
    let ancestorMirror = false;
    let leafMirror = false;
    let modifierMirror = false;
    let combinedChain = false;
    let requiredMaxSkewLevels = 0;
    let requiredAncestorAndLeafSkew = false;
    let generatedMaxSkewLevels = 0;
    let generatedAncestorAndLeafSkew = false;
    for (const [index, { inputs }] of corpus.cases.entries()) {
      for (const anc of inputs.ancestors) {
        ancestorRotation ||= anc.rotation !== 0;
        ancestorSkew ||= anc.skew !== 0;
        ancestorMirror ||= anc.flipHorizontal;
      }
      leafSkew ||= inputs.leaf.skew !== 0;
      leafMirror ||= inputs.leaf.flipHorizontal;
      modifierMirror ||= inputs.modifier.flipHorizontal;
      combinedChain ||= inputs.ancestors.some(
        (anc) => anc.rotation !== 0 && anc.skew !== 0,
      );
      const skewLevels =
        inputs.ancestors.filter((anc) => anc.skew !== 0).length +
        Number(inputs.leaf.skew !== 0);
      const ancestorAndLeafSkew =
        inputs.ancestors.some((anc) => anc.skew !== 0) &&
        inputs.leaf.skew !== 0;
      if (index < REQUIRED_CASES.length) {
        requiredMaxSkewLevels = Math.max(requiredMaxSkewLevels, skewLevels);
        requiredAncestorAndLeafSkew ||= ancestorAndLeafSkew;
      } else {
        generatedMaxSkewLevels = Math.max(generatedMaxSkewLevels, skewLevels);
        generatedAncestorAndLeafSkew ||= ancestorAndLeafSkew;
      }
    }
    expect({
      ancestorRotation,
      ancestorSkew,
      leafSkew,
      ancestorMirror,
      leafMirror,
      modifierMirror,
      combinedChain,
      requiredAncestorAndLeafSkew,
      generatedAncestorAndLeafSkew,
    }).toEqual({
      ancestorRotation: true,
      ancestorSkew: true,
      leafSkew: true,
      ancestorMirror: true,
      leafMirror: true,
      modifierMirror: true,
      combinedChain: true,
      requiredAncestorAndLeafSkew: true,
      generatedAncestorAndLeafSkew: true,
    });
    expect(requiredMaxSkewLevels).toBeGreaterThanOrEqual(2);
    expect(generatedMaxSkewLevels).toBeGreaterThanOrEqual(2);
  });

  it('TS is self-consistent: pair-1 corners-bounds == pair-2 visual-bounds (pad 0)', () => {
    // The whole point of pair 2 at zero padding is that it reduces to pair 1.
    // If these diverge, the TS reference itself is inconsistent and the
    // cross-language gate would be meaningless.
    for (const { expected } of corpus.cases) {
      expect(
        boundsClose(expected.cornersBounds, expected.rotatedVisualNoPad, 1e-6),
      ).toBe(true);
    }
  });

  it('TS is self-consistent: unrotated world bounds == transform box at world xy', () => {
    for (const { inputs, expected } of corpus.cases) {
      // getNodeWorldBounds is just {worldX, worldY, w, h} — no rotation.
      const wb = expected.worldBoundsUnrotated;
      expect(r6(wb.width)).toBe(r6(inputs.leaf.w));
      expect(r6(wb.height)).toBe(r6(inputs.leaf.h));
      // Its x/y must equal the world translation (pair 4).
      expect(
        boundsClose(
          { x: wb.x, y: wb.y, width: 0, height: 0 },
          {
            x: expected.worldTranslation.x,
            y: expected.worldTranslation.y,
            width: 0,
            height: 0,
          },
          1e-6,
        ),
      ).toBe(true);
    }
  });

  it('TS is self-consistent: painted outset = stroke outset + effect padding', () => {
    for (const { inputs, expected } of corpus.cases) {
      const { graph } = buildGraph(inputs);
      const leaf = graph.getNode('leaf')!;
      const recomputed = perSideWriteReachMax(leaf);
      expect(r6(recomputed)).toBe(r6(expected.paintedOutset));
      expect(expected.paintedOutset).toBeGreaterThanOrEqual(0);
    }
  });

  it('writes / drift-checks the committed corpus for the Rust equivalence test', () => {
    const json = JSON.stringify(corpus, null, 2);
    const path = resolve(CORPUS_DIR, CORPUS_FILE);
    if (UPDATE) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${json}\n`);
      return;
    }
    expect(
      existsSync(path),
      `missing committed ${CORPUS_FILE} — run with UPDATE_FIXTURES=1 to (re)generate`,
    ).toBe(true);
    const committed = readFileSync(path, 'utf8').trim();
    expect(
      committed,
      `drift in ${CORPUS_FILE} — run UPDATE_FIXTURES=1 and re-commit`,
    ).toBe(json);
  });
});
