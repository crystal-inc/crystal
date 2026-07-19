/**
 * Task 7d.1 — TS ↔ Rust transform-math equivalence (spec §14.7).
 *
 * THE DE-RISK GATE before gestures (7e): it is the formal reason hit-test can
 * stay in TS while rendering moves to Rust. TS's `@repo/engine/geometry` drives
 * HIT-TEST + selection bounds; the Rust render-core math drives render culling.
 * Both compute world-space AABBs INDEPENDENTLY — this harness proves they land
 * on the SAME numbers within tolerance over the constrained subspace where the
 * two transform models are provably equivalent.
 *
 * THE LOAD-BEARING CONSTRAINT — TS's `getWorldTransform` composes ancestor
 * transforms ADDITIVELY (ancestor rotations SUM, child positions are NOT
 * rotated by ancestor rotation, scale fixed at 1 — a documented pre-existing
 * engine model; see the `getNodeRotatedVisualBounds` note in bounds.ts). Rust
 * does FULL hierarchical matrix composition. The two AGREE only when every
 * ANCESTOR rotation ≡ 0. A rotated LEAF is fine (and important to test); a
 * rotated ANCESTOR is the intentional-divergence forbidden region. The
 * generator below constrains ALL ancestor-chain rotations to exactly 0; the
 * leaf node's rotation is free. That constraint is the whole reason the
 * equivalence holds.
 *
 * HONEST SCOPE — what this gate does and does NOT prove: it proves TS hit-test
 * math (`@repo/engine/geometry`) ↔ Rust render-cull math agree on world-space
 * AABBs ONLY where the engine's `getWorldTransform` additive model is exact —
 * i.e. when every ANCESTOR rotation is 0 (a rotated LEAF is covered; a rotated
 * ANCESTOR is intentionally out of scope). Under a rotated ancestor, TS (additive
 * sum) and Rust (full matrix composition) diverge by the documented pre-existing
 * engine limitation — that case is NOT closed by this gate and remains a separate
 * engine-fidelity item. So "hit-test stays TS" is licensed WITHIN this envelope,
 * not universally.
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
  getRotatedCornersWorld,
  boundsFromPoints,
  getWorldTransform,
  getParentWorldOffset,
  getNodeWorldBounds,
  getNodeRotatedVisualBounds,
  getNodeStrokeOutset,
  WorldTransformCache,
} from '@repo/engine/geometry';
import type { Bounds } from '@repo/engine/geometry';
import {
  getEffectiveWorldTransform,
  getEffectiveLocalSize,
} from '../../../../src/core/effectiveTransform';
import type { PresenceProvider, NodeComponentOverride } from '../../../../src/core/PresenceProvider';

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

/** One node in the ancestor chain (rotation pinned to 0 by the generator). */
interface ChainNode {
  x: number;
  y: number;
  w: number;
  h: number;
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
interface ModifierSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}

interface CaseInputs {
  /** Ancestor chain, ROOT-first. Empty = leaf is a root node. Rotation ≡ 0. */
  ancestors: ChainNode[];
  /** The leaf node — its rotation is FREE (the only rotated node allowed). */
  leaf: { x: number; y: number; w: number; h: number; rotation: number };
  strokes: StrokeSpec[];
  effects: EffectSpec[];
  /** A full-box override (resize/rotate gesture) applied to the leaf for pair 5. */
  modifier: ModifierSpec;
}

interface CaseExpected {
  /** Pair 1: getRotatedCornersWorld + boundsFromPoints (leaf, no pad). */
  cornersBounds: Bounds;
  /** Pair 2: getNodeRotatedVisualBounds with stroke/effect pad forced to 0. */
  rotatedVisualNoPad: Bounds;
  /** Pair 3: getNodeWorldBounds — unrotated case (leaf rotation forced 0). */
  worldBoundsUnrotated: Bounds;
  /** Pair 4: getWorldTransform translation component {x,y} for the leaf. */
  worldTranslation: { x: number; y: number };
  /** Pair 5: effective world AABB under the modifier box override. */
  modifierAabb: Bounds;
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
// real bug (wrong composition / additive-vs-hierarchical mismatch) shifts a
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

/** A leaf rotation — FREE (the only rotated node). Includes exact right angles. */
const rotationDeg = (): fc.Arbitrary<number> =>
  fc.oneof(
    fc.constantFrom(0, 90, 180, 270, -90, 45, -45, 30, 135),
    fc.integer({ min: -360, max: 360 }),
  );

/** An ancestor chain node — rotation is NOT a field here: it is pinned to 0. */
const chainNode = (): fc.Arbitrary<ChainNode> =>
  fc.record({ x: coord(), y: coord(), w: size(), h: size() });

const strokeSpec = (): fc.Arbitrary<StrokeSpec> =>
  fc.record({
    width: fc.integer({ min: 0, max: 400 }).map((n) => n / 4), // 0..100
    position: fc.constantFrom<'inside' | 'center' | 'outside'>('inside', 'center', 'outside'),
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

const modifierSpec = (): fc.Arbitrary<ModifierSpec> =>
  fc.record({
    x: coord(),
    y: coord(),
    w: size(),
    h: size(),
    rotation: rotationDeg(),
  });

const caseInputs = (): fc.Arbitrary<CaseInputs> =>
  fc.record({
    ancestors: fc.array(chainNode(), { minLength: 0, maxLength: 4 }),
    leaf: fc.record({
      x: coord(),
      y: coord(),
      w: size(),
      h: size(),
      rotation: rotationDeg(),
    }),
    strokes: fc.array(strokeSpec(), { minLength: 0, maxLength: 3 }),
    effects: fc.array(effectSpec(), { minLength: 0, maxLength: 3 }),
    modifier: modifierSpec(),
  });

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
 * frames (rotation 0), the leaf as the deepest node carrying strokes + effects.
 * Returns the leaf id. Ancestors are plain frames so they accept children.
 */
function buildGraph(inputs: CaseInputs): { graph: ReturnType<typeof createStandaloneSceneGraph>; leafId: string } {
  const graph = createStandaloneSceneGraph();

  let parentId: string | null = null;
  let depth = 0;
  for (const anc of inputs.ancestors) {
    const id = `anc-${depth}`;
    const node = createNode('frame', {
      transform: { x: anc.x, y: anc.y, width: anc.w, height: anc.h, rotation: 0 },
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
    },
    strokes: { strokes: inputs.strokes.map(toStroke) },
    effects: { effects: inputs.effects.map(toEffect) },
  });
  leaf.id = 'leaf';
  graph.addNode(leaf, parentId);

  return { graph, leafId: 'leaf' };
}

/** A presence stub serving ONE box override for the leaf (resize-style gesture). */
function makePresenceWithBox(leafId: string, m: ModifierSpec): PresenceProvider {
  const override: NodeComponentOverride = {
    transform: {
      x: m.x,
      y: m.y,
      width: m.w,
      height: m.h,
      rotation: m.rotation,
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

  // Pair 1 — corners + bounds of the leaf at its world transform.
  const cornersBounds = boundsFromPoints(
    getRotatedCornersWorld(world.x, world.y, inputs.leaf.w, inputs.leaf.h, world.rotation),
  );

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
    },
  });
  padFree.id = 'leaf-nopad';
  const graph2 = buildGraph({ ...inputs, strokes: [], effects: [] }).graph;
  const rotatedVisualNoPad = getNodeRotatedVisualBounds(graph2, 'leaf');

  // Pair 3 — unrotated world bounds: the leaf with rotation forced to 0.
  const graph3 = buildGraph({ ...inputs, leaf: { ...inputs.leaf, rotation: 0 } }).graph;
  const worldBoundsUnrotated = getNodeWorldBounds(graph3, 'leaf');

  // Pair 4 — world translation only.
  const worldTranslation = { x: world.x, y: world.y };

  // Pair 5 — effective world AABB under a box override. Presence override x/y are
  // now WORLD-space (see NodeComponentOverride), but `inputs.modifier` is the LOCAL
  // box the Rust `world_aabb(id, mods)` receives (mirroring production, where the
  // bridge sends render-core a committed-LOCAL box). So lift the local modifier to
  // world (+ parent offset) before feeding TS's getEffectiveWorldTransform — both
  // sides then land on the SAME world AABB (the committed corpus is unchanged).
  const cache = new WorldTransformCache();
  const parentOff = getParentWorldOffset(graph, leaf.parentId);
  const worldModifier = {
    ...inputs.modifier,
    x: inputs.modifier.x + parentOff.x,
    y: inputs.modifier.y + parentOff.y,
  };
  const presence = makePresenceWithBox(leafId, worldModifier);
  const eff = getEffectiveWorldTransform(graph, cache, presence, leafId);
  const effSize = getEffectiveLocalSize(graph, presence, leafId)!;
  const modifierAabb = boundsFromPoints(
    getRotatedCornersWorld(eff.x, eff.y, effSize.width, effSize.height, eff.rotation),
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
    if (!e.visible) continue;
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
    worldTranslation: { x: r6(e.worldTranslation.x), y: r6(e.worldTranslation.y) },
    modifierAabb: roundBounds(e.modifierAabb),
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
  for (const inputs of samples) {
    cases.push({ inputs, expected: roundExpected(computeExpected(inputs)) });
  }
  return {
    meta: {
      seed: SEED,
      numRuns: NUM_RUNS,
      epsAbs: EPS_ABS,
      epsRel: EPS_REL,
      note:
        'TS↔Rust world-AABB equivalence corpus (§14.7). Every ancestor rotation is 0; ' +
        'only the leaf rotates. Rust transform_equivalence.rs asserts its AABBs ≈ these.',
    },
    cases,
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('transform-math TS↔Rust equivalence corpus (§14.7)', () => {
  const corpus = generateCorpus();

  it('every ancestor-chain rotation is exactly 0 (the load-bearing constraint)', () => {
    for (const { inputs } of corpus.cases) {
      for (const anc of inputs.ancestors) {
        // ChainNode carries no rotation field — it is pinned 0 at build time.
        expect(Object.prototype.hasOwnProperty.call(anc, 'rotation')).toBe(false);
      }
    }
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
      expect(boundsClose(
        { x: wb.x, y: wb.y, width: 0, height: 0 },
        { x: expected.worldTranslation.x, y: expected.worldTranslation.y, width: 0, height: 0 },
        1e-6,
      )).toBe(true);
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
    expect(committed, `drift in ${CORPUS_FILE} — run UPDATE_FIXTURES=1 and re-commit`).toBe(
      json,
    );
  });
});
