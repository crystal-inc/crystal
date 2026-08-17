// packages/renderer/src/render-core/readback/renderCoreFrameMetrics.ts
//
// The frame-metrics VALUE types the `RenderCoreCanvasEngine` shell speaks to its
// DEV-tools profiler sink — the TS-engine per-stage timing, the per-frame sample
// handed to a `FrameMetricsSink`, and the zero-timing baseline. Pure types +
// constant, no engine state; the shell re-exports them so consumers importing
// from `RenderCoreCanvasEngine` see no change. The render-core snapshot decode
// itself lives in `./FrameMetricsSnapshot` (`parseFrameMetrics`).
import type { FrameMetricsSnapshot } from './FrameMetricsSnapshot';
import { NO_STAGE_TIMINGS, type StageTiming } from '../../core/frameTiming';

export { NO_STAGE_TIMINGS, totalStageMs, type StageTiming } from '../../core/frameTiming';

/**
 * The TS-ENGINE per-stage timing (ms) the shell measures around its own per-frame
 * work — the costs the render-core read-back can't see because they happen in JS
 * BEFORE (and the chrome/presence pushes around) the wasm `render()` call. The
 * profiler v2 uses these to split the rAF frame budget into `wasm render` (the
 * read-back's `totalFrameUs`), `ts engine` (Σ of these), and the unexplained
 * `browser/other` gap (`dt − wasm − ts`). Measured with `performance.now()`.
 */
export interface TsEngineTiming {
  // ── before the push sequence ───────────────────────────────────────────────
  // These four ran on every frame all along and were timed on none of them, so
  // they landed in the remainder whose own doc comment called them the browser's
  // cost. The geometry fixpoint — the most expensive of them on a large document
  // — was inside `systemsMs`.
  /** Reading the live graph + rebinding the serializer on a page switch. */
  graphBindMs: number;
  /** `DirtyTracker.poll()` — re-diffing the provider state. */
  pollMs: number;
  /** `DirtyTracker.flush()` — draining the accumulated dirty set. */
  flushMs: number;
  /**
   * The whole systems pass. Σ of {@link systems} is slightly LESS — the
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
   * The geometry fixpoint's own stages, summed across its passes — the split of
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
   * Σ of every phase above — the whole TS-engine frame cost (excludes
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
 * schedules itself, and returns — so the same timer measures an IPC post (≈ 0)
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
   * on a host whose render loop lives elsewhere — there the snapshot is a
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
 * and samples come one per paint. A host that declares nothing is read as this —
 * the shape the profiler was originally written against.
 */
export const IN_PROCESS_FRAME_METRICS: FrameMetricsCapabilities = Object.freeze({
  rendererCostMeasured: true,
  frameIntervalMeaning: 'paint-interval',
});

/**
 * The TS-ENGINE per-frame COUNTERS — what the shell's stages DID, as opposed to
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
  /** Non-convergence diagnostics — the plan still moving at the pass cap. */
  geometryNonConvergence: number;
}

/** The all-zero counters — no shell stage reported anything for this frame. */
export const ZERO_TS_ENGINE_COUNTERS: TsEngineCounters = {
  geometryPatches: 0,
  geometryPasses: 0,
  geometryNonConvergence: 0,
};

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
   * awake-but-idle canvas is made of — and emitting only on rendered frames made
   * that state invisible. When `false` the render-core `snapshot` still holds the
   * LAST COMPLETED frame's numbers, which are not this tick's: a consumer that
   * sums render work must skip these samples or it counts the same frame twice.
   */
  rendered: boolean;
  /** The TS-engine per-stage timings measured around this frame's shell work. */
  tsEngine: TsEngineTiming;
  /** The TS-engine per-frame counters — what those stages did, not how long. */
  tsCounters: TsEngineCounters;
  /**
   * What the host these numbers came from actually measures. Carried on the
   * sample so a reader of an EXPORTED recording knows which host produced it
   * without being told out of band.
   */
  frameMetrics: FrameMetricsCapabilities;
}

/** A registered per-frame metrics consumer (the dev-tools profiler overlay). */
export type FrameMetricsSink = (sample: FrameMetricsSample) => void;

/** The all-zero TS-engine timing — the baseline before the first metrics frame. */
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
