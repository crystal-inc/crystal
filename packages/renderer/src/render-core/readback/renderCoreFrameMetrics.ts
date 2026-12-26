import { type DevWorkTimingBatch } from '@repo/shared';
// packages/renderer/src/render-core/readback/renderCoreFrameMetrics.ts
//
// The frame-metrics VALUE types the `RenderCoreCanvasEngine` shell speaks to its
// DEV-tools profiler sink: the TS-engine per-stage timing, the per-frame sample
// handed to a `FrameMetricsSink`, and the zero-timing baseline. Pure types +
// constant, no engine state; the shell re-exports them so consumers importing
// from `RenderCoreCanvasEngine` see no change. The render-core snapshot decode
// itself lives in `./FrameMetricsSnapshot` (`parseFrameMetrics`).
import type { FrameMetricsSnapshot } from './FrameMetricsSnapshot';
import type { GpuFrameTiming } from '../gpu';
import type { InputLatencySample } from '../latency';
import type { InteractionEventCost } from '../../interactions/interactionCost';
import { NO_STAGE_TIMINGS, type StageTiming } from '../../core/frameTiming';

export {
  NO_STAGE_TIMINGS,
  totalStageMs,
  type StageTiming,
} from '../../core/frameTiming';

/**
 * The TS-ENGINE per-stage timing (ms) the shell measures around its own per-frame
 * work: the costs the render-core read-back can't see because they happen in JS
 * BEFORE (and the chrome/presence pushes around) the wasm `render()` call. The
 * profiler v2 uses these to split the rAF frame budget into `wasm render` (the
 * read-back's `totalFrameUs`), `ts engine` (Σ of these), and the unexplained
 * `browser/other` gap (`dt − wasm − ts`). Measured with `performance.now()`.
 */
export interface TsEngineTiming {
  // ── before the push sequence ───────────────────────────────────────────────
  // These four ran on every frame all along and were timed on none of them, so
  // they landed in the remainder whose own doc comment called them the browser's
  // cost. The geometry fixpoint, the most expensive of them on a large document,
  // was inside `systemsMs`.
  /** Reading the live graph + rebinding the serializer on a page switch. */
  graphBindMs: number;
  /** `DirtyTracker.poll()`: re-diffing the provider state. */
  pollMs: number;
  /** `DirtyTracker.flush()`: draining the accumulated dirty set. */
  flushMs: number;
  /**
   * The whole systems pass. Σ of {@link systems} is slightly LESS: the
   * difference is the loop and the profiler's own clock reads, which belong to
   * the frame but to no system.
   */
  systemsMs: number;
  /**
   * Per-registered-system wall time, in registration order. A list, not fields:
   * which systems exist is the composition root's decision, and a fixed set of
   * fields would silently stop covering the pass the day one was added.
   */
  systems: readonly StageTiming[];
  /**
   * The geometry fixpoint's own stages, summed across its passes: the split of
   * the single largest entry in {@link systems} on a document with text. Empty
   * on a frame where the fixpoint did not run.
   */
  geometryStages: readonly StageTiming[];

  // ── the push sequence ──────────────────────────────────────────────────────
  /** Serializing the scene delta (`serializeBulk` / `serializeIncremental`). */
  serializeMs: number;
  /** Pushing the camera (`set_viewport`). */
  viewportMs: number;
  /** Building + encoding the screen-space chrome (`ChromeProducer` + `set_chrome`). */
  chromeMs: number;
  /** Pushing presence gesture overlays (`PresenceModifierBridge.apply`). */
  presenceMs: number;
  /** Pushing the canvas background (`set_background`). */
  backgroundMs: number;

  /**
   * Σ of every phase above: the whole TS-engine frame cost (excludes
   * `core.render`). `geometryStages` is a SPLIT of one entry in `systems`, not
   * an addition to it, so it is not summed here.
   */
  totalMs: number;
}

/**
 * What a host's frame metrics actually MEASURE.
 *
 * The two hosts differ in one method, and the difference is not a detail. On the
 * in-process WASM host `render()` PAINTS, so its wall-to-wall timer is that
 * frame's renderer cost and the gap between samples is the gap between paints.
 * On the IPC host `render()` posts a buffered frame to a render thread that
 * schedules itself, and returns, so the same timer measures an IPC post (≈ 0)
 * and the same gap measures how often the shell ships a commit.
 *
 * Reporting the first as a renderer cost is worse than reporting nothing: a zero
 * points the reader away from the renderer, which is exactly where the time
 * went. So a host declares what it measures and the profiler can say "not
 * measured here" instead of "free".
 */
export interface FrameMetricsCapabilities {
  /**
   * Does the snapshot describe the frame the tick that read it produced? `false`
   * on a host whose render loop lives elsewhere. There the snapshot is a
   * background-refreshed copy of some earlier completed frame, on another
   * timeline entirely.
   */
  readonly rendererCostMeasured: boolean;
  /**
   * What the gap between samples describes: the interval between PAINTS
   * (in-process), or the cadence at which the shell COMMITS a frame to a render
   * thread that paints on its own schedule.
   */
  readonly frameIntervalMeaning: 'paint-interval' | 'commit-cadence';
}

/**
 * The in-process default: `render()` paints, so what it reports is this frame's,
 * and samples come one per paint. A host that declares nothing is read as this:
 * the shape the profiler was originally written against.
 */
export const IN_PROCESS_FRAME_METRICS: FrameMetricsCapabilities = Object.freeze(
  {
    rendererCostMeasured: true,
    frameIntervalMeaning: 'paint-interval',
  },
);

/**
 * The TS-ENGINE per-frame COUNTERS: what the shell's stages DID, as opposed to
 * how long they took. A counter is the more diagnostic of the two wherever the
 * question is "should this frame have happened at all": three geometry patches
 * on a scene nobody is touching says more than the microseconds spent producing
 * them, because the milliseconds look unremarkable and the patches do not.
 */
export interface TsEngineCounters {
  /** Nodes the geometry fixpoint wrote a component patch for this frame. */
  geometryPatches: number;
  /** Fixpoint passes run before the plan stopped changing (0 = it did not run). */
  geometryPasses: number;
  /** Non-convergence diagnostics: the plan still moving at the pass cap. */
  geometryNonConvergence: number;
}

/** The engine's work since it started: per-frame counters summed, plus what no frame owns. */
export interface EngineWorkTotals {
  readonly geometryPatches: number;
  readonly geometryPasses: number;
  /** Component instances resolved by walking their tree instead of reusing one. */
  readonly instanceTreeWalks: number;
}

/** The all-zero counters: no shell stage reported anything for this frame. */
export const ZERO_TS_ENGINE_COUNTERS: TsEngineCounters = {
  geometryPatches: 0,
  geometryPasses: 0,
  geometryNonConvergence: 0,
};

/**
 * WHY a frame ran.
 *
 * The render-on-demand loop has several independent wake sources and, until
 * this existed, a frame carried no record of which one fired. That is what made
 * "the canvas never sleeps" unattributable: the loop was demonstrably awake and
 * nothing said on whose behalf.
 *
 * Every literal below names ONE call site (or, where noted, one narrow bundle of
 * them). They are deliberately not equal to each other; see the per-source
 * notes: `context-restore` asking for a whole-scene resync is CORRECT, while
 * `local-scene` asking for one is a known over-invalidation that has the node
 * ids to be precise with. Reporting them as one number would imply four
 * equivalent problems where there is at most one.
 */
export type WakeSource =
  /** Engine `init`: the first frame's arming. Fires exactly once per engine. */
  | 'init'
  /** `CanvasStateProvider.subscribe`: the host's store said something moved. */
  | 'state'
  /** `PresenceProvider.subscribe`: a local or remote gesture overlay changed. */
  | 'presence'
  /** The keyed `gesture/canvasBackground` presence slot (a background scrub). */
  | 'canvas-background'
  /** The variable store's own subscription. */
  | 'variables'
  /** `ctx.requestRender`: a system, interaction or plugin asked for a repaint. */
  | 'request-render'
  /** Container resize / device-pixel-ratio change. Signals; does not wake. */
  | 'surface-resize'
  /**
   * WebGL context restore. Requests a whole-scene resync, and CORRECTLY so:
   * the fresh `RenderState` has empty pools, so there is nothing narrower to
   * ask for.
   */
  | 'context-restore'
  /**
   * The graph binding's resource paths: font bytes registered, asset bytes
   * decoded and pushed, and the delta-apply recovery ladder's re-bulk wake.
   * A BUNDLE: those three share one `markDirty` dep on `RenderCoreGraphBinding`,
   * and splitting them needs a change in that file.
   */
  | 'resource-push'
  /** A component source on the active page changed: exactly its instances. */
  | 'component-source'
  /**
   * The scene delta streaming a large scene in after its first frame: the
   * roots the canvas did not show yet, a bounded batch per frame, until the
   * render-core mirror holds the whole page.
   */
  | 'scene-stream'
  /** `setDebugTiles` / `setPhantomCheck`: a dev-tools toggle repaint. */
  | 'debug-toggle'
  /**
   * The product's `LocalScene` overlay subscription. Invalidates the change's
   * `affectedIds`; only a change that names none (an owner rebind) requests a
   * whole-scene resync.
   */
  | 'local-scene'
  /**
   * The product's `document.fonts` `loadingdone` listener. Also a whole-scene
   * resync, but genuinely harder to narrow: the event carries a font family,
   * not the ids of the text nodes that use it.
   */
  | 'fonts'
  /**
   * The pointer moved, pressed or left while render-core reported a
   * pointer-reading program on screen (`RenderCoreHost.programPointerLive`).
   * A pointer change with none on screen wakes nothing.
   */
  | 'program-pointer'
  /** `setProgramAnimation`: program animation paused or resumed. */
  | 'program-animation'
  /** A caller that passed no source. A non-zero count here is a missing literal. */
  | 'unattributed';

/**
 * Every {@link WakeSource}, in a stable order. The overlay iterates THIS rather
 * than a hand-written row list, so a source added here appears without anyone
 * editing the overlay.
 */
export const WAKE_SOURCES: readonly WakeSource[] = Object.freeze([
  'init',
  'state',
  'presence',
  'canvas-background',
  'variables',
  'request-render',
  'surface-resize',
  'context-restore',
  'resource-push',
  'component-source',
  'scene-stream',
  'debug-toggle',
  'local-scene',
  'fonts',
  'program-pointer',
  'program-animation',
  'unattributed',
] as const);

const WAKE_SOURCE_SET: ReadonlySet<string> = new Set<string>(WAKE_SOURCES);

/** Narrow an arbitrary string to a known {@link WakeSource}. */
export function isWakeSource(value: string): value is WakeSource {
  return WAKE_SOURCE_SET.has(value);
}

/**
 * Per-source counts for one frame. SPARSE: a source that did nothing is
 * absent rather than present as `0`, so an exported line stays proportional to
 * what actually happened instead of carrying the whole vocabulary every tick.
 */
export type WakeSourceCounts = Readonly<Partial<Record<WakeSource, number>>>;

/**
 * The dense, mutable counter the frame driver accumulates into. Preallocated
 * once per driver so counting a wake is a property increment and never an
 * allocation. That is what lets the counting stay on the production path.
 */
export type WakeSourceCounter = Record<WakeSource, number>;

/** A fresh all-zero {@link WakeSourceCounter}. */
export function createWakeSourceCounter(): WakeSourceCounter {
  const counter = {} as WakeSourceCounter;
  for (const source of WAKE_SOURCES) counter[source] = 0;
  return counter;
}

/** Read a counter into its sparse per-frame form and zero it. */
export function drainWakeSourceCounter(counter: WakeSourceCounter): {
  counts: WakeSourceCounts;
  total: number;
} {
  const counts: Partial<Record<WakeSource, number>> = {};
  let total = 0;
  for (const source of WAKE_SOURCES) {
    const n = counter[source];
    if (n === 0) continue;
    counts[source] = n;
    total += n;
    counter[source] = 0;
  }
  return { counts, total };
}

/**
 * Why this frame ran, by source, since the previous emitted sample.
 *
 * Three counts, because they answer three different questions and collapsing
 * them over-reports:
 *
 *  - {@link signalled}: who told the driver state moved. This is the "why did
 *    this frame re-diff" number, and it counts the `wake: false` signals too.
 *  - {@link woke}: who actually ARMED a new animation frame, i.e. found the
 *    loop asleep and started it. A source that signals every frame of an
 *    already-running loop shows a high `signalled` and a near-zero `woke`;
 *    counting the two as one would credit it with waking a canvas it merely
 *    kept awake.
 *  - {@link markAll}: who asked for a WHOLE-SCENE resync. Separate again,
 *    because a signal is cheap and a full resync is O(scene): the same source
 *    can appear in both, and which of the two it is decides what a fix would be.
 */
export interface WakeAttribution {
  /** Per-source `signalStateChange` calls (including `wake: false` signals). */
  readonly signalled: WakeSourceCounts;
  /** Per-source calls that armed a NEW animation frame (the loop was asleep). */
  readonly woke: WakeSourceCounts;
  /** Per-source whole-scene `DirtyTracker.markAll()` requests. */
  readonly markAll: WakeSourceCounts;
  /** Σ {@link signalled}. */
  readonly signalledTotal: number;
  /** Σ {@link woke}. */
  readonly wokeTotal: number;
  /** Σ {@link markAll}. */
  readonly markAllTotal: number;
}

/** Nothing signalled, nothing woke, nothing asked for a resync. */
export const ZERO_WAKE_ATTRIBUTION: WakeAttribution = Object.freeze({
  signalled: Object.freeze({}),
  woke: Object.freeze({}),
  markAll: Object.freeze({}),
  signalledTotal: 0,
  wokeTotal: 0,
  markAllTotal: 0,
});

/**
 * One per-frame metrics sample handed to a registered {@link FrameMetricsSink}.
 * The render-core snapshot plus the JS-side timings the dev-tools profiler needs
 * but render-core can't know: the `performance.now()` timestamp the frame was
 * sampled at, the rAF inter-frame delta (ms) since the previous emitted frame
 * (`0` for the first), and the {@link TsEngineTiming} per-stage split of the
 * shell's own per-frame work. DEV-tools only; never read in production.
 */
export interface FrameMetricsSample {
  /** render-core's decoded last-frame snapshot (counters + per-pass µs + VRAM). */
  snapshot: FrameMetricsSnapshot;
  /** `performance.now()` at the moment of the read-back (ms). */
  timestampMs: number;
  /** Inter-SAMPLE delta since the previous emitted sample (ms; `0` on the first). */
  deltaMs: number;
  /**
   * Did this tick produce a frame? A sample is emitted for EVERY tick of the
   * drive loop, because a tick that woke and rendered nothing is exactly what an
   * awake-but-idle canvas is made of, and emitting only on rendered frames made
   * that state invisible. When `false` the render-core `snapshot` still holds the
   * LAST COMPLETED frame's numbers, which are not this tick's: a consumer that
   * sums render work must skip these samples or it counts the same frame twice.
   */
  rendered: boolean;
  /** Native render work and delayed GPU markers advance independently of the shell tick. */
  nativeObservation?: { core: boolean; gpu: boolean; missed: number };
  /** The TS-engine per-stage timings measured around this frame's shell work. */
  tsEngine: TsEngineTiming;
  /** The TS-engine per-frame counters: what those stages did, not how long. */
  tsCounters: TsEngineCounters;
  /**
   * What the host these numbers came from actually measures. Carried on the
   * sample so a reader of an EXPORTED recording knows which host produced it
   * without being told out of band.
   */
  frameMetrics: FrameMetricsCapabilities;
  /**
   * GPU timings that became READY during this tick: empty when the host offers
   * no GPU timing, or when nothing resolved yet.
   *
   * A list rather than one value, and not this tick's own frame: a timer query
   * answers a frame or two after the frame it timed, so each sample carries the
   * id of the frame it belongs to and a reader attributes it backwards. Reading
   * these as "the GPU cost of this tick" is the one wrong way to use them.
   */
  gpu: readonly GpuFrameTiming[];
  /**
   * Input→paint latencies that RESOLVED on this tick: confirmed against
   * painted pixels, not frame boundaries.
   *
   * A list and not this tick's own number: a mark resolves on whichever later
   * frame actually shows it, which is the entire quantity being measured. Empty
   * on a tick where nothing resolved, which is most of them.
   */
  latency: readonly InputLatencySample[];
  /**
   * What the pointer events routed on this tick COST: one entry per event,
   * with the counted operations each of them triggered.
   *
   * The companion to `latency`, and the reason it exists: latency says a drag
   * felt slow, and this says what the drag did. Mostly counts, because the
   * finding on this path was a count: an idle `pointermove` deriving the
   * effective scene graph more than once.
   */
  interactions: readonly InteractionEventCost[];
  /** DEV JS work completed since the previous sample; inclusive nested spans. */
  workTiming?: DevWorkTimingBatch;
  /**
   * WHY this tick ran: the per-source wake counts accumulated since the
   * previous sample. On an idle document this is the whole question: either
   * every source reads zero (the loop is asleep and the samples stop), or one
   * of them is named and firing every frame.
   */
  wake: WakeAttribution;
}

/** A registered per-frame metrics consumer (the dev-tools profiler overlay). */
export type FrameMetricsSink = (sample: FrameMetricsSample) => void;

/** The all-zero TS-engine timing: the baseline before the first metrics frame. */
export const ZERO_TS_ENGINE_TIMING: TsEngineTiming = {
  graphBindMs: 0,
  pollMs: 0,
  flushMs: 0,
  systemsMs: 0,
  systems: NO_STAGE_TIMINGS,
  geometryStages: NO_STAGE_TIMINGS,
  serializeMs: 0,
  viewportMs: 0,
  chromeMs: 0,
  presenceMs: 0,
  backgroundMs: 0,
  totalMs: 0,
};
