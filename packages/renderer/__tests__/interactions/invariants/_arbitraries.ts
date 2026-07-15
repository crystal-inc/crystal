/**
 * fast-check arbitraries + a real-graph harness for the `LiveGesture` invariant
 * suite.
 *
 * Underscore-prefixed so Vitest's `__tests__/**\/*.test.ts` glob never runs it
 * as a test file (repo convention — see `_rendererArbitraries.ts`).
 *
 * The harness is deliberately REAL where it counts: the SceneGraph is a genuine
 * `createStandaloneSceneGraph()` (the same CRDT-backed implementation the app
 * runs), the `state.commit(label, fn)` adapter lands `fn` in ONE `batchUpdate`
 * (one version bump — mirroring production `doc.atomic`), and the `LiveGesture`
 * under test is the production class. Only the `PresenceProvider` is an
 * in-memory stand-in — the whole point of the suite is to prove the gesture
 * touches ONLY presence and NEVER the committed graph before `commit`.
 */

import { fc } from '@fast-check/vitest';

import { createNode } from '@repo/engine/nodes';
import type { AppearanceComponent, NodeComponents, TransformComponent } from '@repo/engine/nodes';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { BlendMode, Fill, RGBA } from '@repo/paint';

import type {
  GesturePresence,
  KeyedPresence,
  NodeComponentOverride,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';
import { LiveGesture, type GestureTarget } from '../../../src/interactions/LiveGesture';
import type { CanvasStateProvider } from '../../../src/types';

// ---------------------------------------------------------------------------
// Seeded scene
// ---------------------------------------------------------------------------

/** Ids the harness seeds into every fresh graph. Property arbitraries pick
 *  preview targets from these (plus a couple of ghost ids that were never
 *  seeded, to prove a preview of a non-existent node still never writes). */
export const SEEDED_NODE_IDS = ['seed-a', 'seed-b', 'seed-c', 'seed-d'] as const;

/** The default opacity every seeded node starts at — used to assert that ids
 *  NOT previewed keep their committed value after a commit. */
export const SEED_DEFAULT_OPACITY = 1;

/** Ids that are deliberately absent from the graph. */
const GHOST_NODE_IDS = ['ghost-x', 'ghost-y'] as const;

// ---------------------------------------------------------------------------
// In-memory PresenceProvider (the ONLY fake — the graph is real)
// ---------------------------------------------------------------------------

/** Records local-gesture + keyed writes so the suite could inspect them; it
 *  has no access to the graph, so a gesture that only reaches presence can
 *  never mutate the committed document through it. */
export class InMemoryPresence implements PresenceProvider {
  private local: GesturePresence | null = null;
  readonly keyed = new Map<string, unknown>();

  getLocalPresence(): GesturePresence | null {
    return this.local;
  }
  setLocalPresence(next: GesturePresence | null): void {
    this.local = next;
  }
  getRemotePresences(): ReadonlyMap<number, GesturePresence> {
    return new Map();
  }
  subscribe(): () => void {
    return () => {};
  }
  setLocalKey<T>(key: string, value: T | null): void {
    if (value === null) this.keyed.delete(key);
    else this.keyed.set(key, value);
  }
  setSharedKey<T>(key: string, value: T | null): void {
    this.setLocalKey(key, value);
  }
  getKeyedPresences(): ReadonlyMap<string, KeyedPresence> {
    return new Map();
  }
  subscribeKeyed(): () => void {
    return () => {};
  }
}

// ---------------------------------------------------------------------------
// Harness — real graph + real LiveGesture + counting commit adapter
// ---------------------------------------------------------------------------

export interface GestureHarness {
  graph: SceneGraph;
  gesture: LiveGesture;
  presence: InMemoryPresence;
  localScene: LocalScene;
  /** How many times `state.commit(...)` actually ran (a bare click must be 0). */
  commitCount: () => number;
}

/** Which ephemeral overlay a gesture mirrors node previews to. */
export type OverlayBackend = 'presence' | 'localScene';

/**
 * Fresh graph seeded with {@link SEEDED_NODE_IDS} (each a rect at opacity
 * {@link SEED_DEFAULT_OPACITY}), a real `LiveGesture`, a real `LocalScene` bound
 * to that graph, and a `commit` adapter that lands the write in a single
 * `batchUpdate` — one version bump per commit, exactly like production
 * `doc.atomic`.
 *
 * `overlay` selects the node-preview backend under test. The invariant is
 * backend-agnostic: neither backend may touch the committed graph before commit,
 * so the guardian runs for BOTH (LocalScene's `override` writes an overlay map,
 * NOT `mainScene`).
 */
export function setupGesture(overlay: OverlayBackend = 'localScene'): GestureHarness {
  const graph = createStandaloneSceneGraph();
  for (const id of SEEDED_NODE_IDS) {
    const base = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: SEED_DEFAULT_OPACITY,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    graph.addNode({ ...base, id });
  }

  let commits = 0;
  const state = {
    commit: async (_label: string, fn: () => void): Promise<void> => {
      commits++;
      graph.batchUpdate(fn);
    },
    getGraph: () => graph,
  } as unknown as CanvasStateProvider;

  const presence = new InMemoryPresence();
  const localScene = new LocalScene(graph);
  const gesture = new LiveGesture({
    presence,
    state,
    localScene: localScene.forOwner(Symbol('test-gesture')),
    overlay,
  });
  return { graph, gesture, presence, localScene, commitCount: () => commits };
}

// ---------------------------------------------------------------------------
// Component-value arbitraries — full, valid component values (override replaces
// the whole slot, so partials are not a thing here)
// ---------------------------------------------------------------------------

const unit = fc.double({ min: 0, max: 1, noNaN: true });

const BLEND_MODES: readonly BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];

const rgbaArb: fc.Arbitrary<RGBA> = fc.record({
  r: unit,
  g: unit,
  b: unit,
  a: unit,
});

const transformArb: fc.Arbitrary<TransformComponent> = fc.record({
  x: fc.integer({ min: -10_000, max: 10_000 }),
  y: fc.integer({ min: -10_000, max: 10_000 }),
  width: fc.integer({ min: 0, max: 10_000 }),
  height: fc.integer({ min: 0, max: 10_000 }),
  rotation: fc.integer({ min: -360, max: 360 }),
});

const appearanceArb: fc.Arbitrary<AppearanceComponent> = fc.record({
  opacity: unit,
  visible: fc.boolean(),
  locked: fc.boolean(),
  blendMode: fc.constantFrom(...BLEND_MODES),
});

const fillArb: fc.Arbitrary<Fill> = fc.record({
  paint: rgbaArb.map((color) => ({ type: 'solid' as const, color })),
  opacity: unit,
  visible: fc.boolean(),
});

const fillsComponentArb: fc.Arbitrary<NonNullable<NodeComponents['fills']>> = fc
  .array(fillArb, { minLength: 0, maxLength: 3 })
  .map((fills) => ({ fills }));

/** A realistic, replace-whole-slot component patch — one of transform,
 *  appearance, or a fills collection. */
const richNodePatchArb: fc.Arbitrary<NodeComponentOverride> = fc.oneof(
  transformArb.map((transform) => ({ transform })),
  appearanceArb.map((appearance) => ({ appearance })),
  fillsComponentArb.map((fills) => ({ fills })),
);

// ---------------------------------------------------------------------------
// Preview-target arbitraries
// ---------------------------------------------------------------------------

/** Any preview target id — mostly seeded, sometimes a ghost id (never seeded),
 *  so the guardian proves even a preview of a non-existent node never writes. */
const previewNodeIdArb = fc.constantFrom<string>(...SEEDED_NODE_IDS, ...GHOST_NODE_IDS);

const nodeTargetArb: fc.Arbitrary<GestureTarget> = fc.record({
  kind: fc.constant<'node'>('node'),
  id: previewNodeIdArb,
  patch: richNodePatchArb,
});

const docStateTargetArb: fc.Arbitrary<GestureTarget> = fc.record({
  kind: fc.constant<'docState'>('docState'),
  key: fc.constantFrom('canvasBackground', 'gridColor'),
  value: fc.oneof(fc.integer(), fc.string(), fc.boolean()),
});

const variableTargetArb: fc.Arbitrary<GestureTarget> = fc.record({
  kind: fc.constant<'variable'>('variable'),
  path: fc.constantFrom('color.brand', 'spacing.base', 'radius.md'),
  value: fc.oneof(fc.integer(), fc.string()),
});

/** The broadest, most adversarial mix — node overrides (incl. ghosts) plus
 *  keyed docState + variable previews. Every one of these must land on presence
 *  ONLY. This is the guardian's arbitrary. */
export const previewSeqArb: fc.Arbitrary<GestureTarget[]> = fc.array(
  fc.oneof(
    { weight: 5, arbitrary: nodeTargetArb },
    { weight: 1, arbitrary: docStateTargetArb },
    { weight: 1, arbitrary: variableTargetArb },
  ),
  { minLength: 1, maxLength: 12 },
);

/** Same mix, but allowed to be empty — for the degenerate-input guard. */
export const maybeEmptyPreviewSeqArb: fc.Arbitrary<GestureTarget[]> = fc.array(
  fc.oneof(
    { weight: 5, arbitrary: nodeTargetArb },
    { weight: 1, arbitrary: docStateTargetArb },
    { weight: 1, arbitrary: variableTargetArb },
  ),
  { minLength: 0, maxLength: 12 },
);

// ---------------------------------------------------------------------------
// Opacity-scoped preview arbitrary — a node target whose patch is a full
// appearance component with a generated opacity that is ALWAYS below the seed
// default. That makes property 2's "final override applied" assertion both
// exact (no float arithmetic) AND meaningful (a passing assertion proves the
// commit actually wrote — the value can never coincide with the seed default).
// ---------------------------------------------------------------------------

export interface OpacityPreview {
  kind: 'node';
  id: (typeof SEEDED_NODE_IDS)[number];
  patch: { appearance: AppearanceComponent };
}

const belowDefaultOpacity = fc.double({ min: 0, max: 0.95, noNaN: true });

const opacityTargetArb: fc.Arbitrary<OpacityPreview> = fc.record({
  kind: fc.constant<'node'>('node'),
  id: fc.constantFrom(...SEEDED_NODE_IDS),
  patch: fc
    .record({
      opacity: belowDefaultOpacity,
      visible: fc.boolean(),
      locked: fc.boolean(),
      blendMode: fc.constantFrom(...BLEND_MODES),
    })
    .map((appearance) => ({ appearance })),
});

/** Non-empty sequence of appearance-opacity previews over seeded ids only. */
export const opacityPreviewSeqArb: fc.Arbitrary<OpacityPreview[]> = fc.array(opacityTargetArb, {
  minLength: 1,
  maxLength: 12,
});
