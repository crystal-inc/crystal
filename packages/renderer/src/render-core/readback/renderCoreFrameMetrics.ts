// packages/renderer/src/render-core/readback/renderCoreFrameMetrics.ts
//
// The frame-metrics VALUE types the `RenderCoreCanvasEngine` shell speaks to its
// DEV-tools profiler sink — the TS-engine per-stage timing, the per-frame sample
// handed to a `FrameMetricsSink`, and the zero-timing baseline. Pure types +
// constant, no engine state; the shell re-exports them so consumers importing
// from `RenderCoreCanvasEngine` see no change. The render-core snapshot decode
// itself lives in `./FrameMetricsSnapshot` (`parseFrameMetrics`).
import type { FrameMetricsSnapshot } from './FrameMetricsSnapshot';

/**
 * The TS-ENGINE per-stage timing (ms) the shell measures around its own per-frame
 * work — the costs the render-core read-back can't see because they happen in JS
 * BEFORE (and the chrome/presence pushes around) the wasm `render()` call. The
 * profiler v2 uses these to split the rAF frame budget into `wasm render` (the
 * read-back's `totalFrameUs`), `ts engine` (Σ of these), and the unexplained
 * `browser/other` gap (`dt − wasm − ts`). Measured with `performance.now()`.
 */
export interface TsEngineTiming {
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
  /** Σ of the above — the whole TS-engine frame cost (excludes `core.render`). */
  totalMs: number;
}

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
  /** Inter-frame delta since the previous emitted sample (ms; `0` on the first). */
  deltaMs: number;
  /** The TS-engine per-stage timings measured around this frame's shell work. */
  tsEngine: TsEngineTiming;
}

/** A registered per-frame metrics consumer (the dev-tools profiler overlay). */
export type FrameMetricsSink = (sample: FrameMetricsSample) => void;

/** The all-zero TS-engine timing — the baseline before the first metrics frame. */
export const ZERO_TS_ENGINE_TIMING: TsEngineTiming = {
  serializeMs: 0,
  viewportMs: 0,
  chromeMs: 0,
  presenceMs: 0,
  backgroundMs: 0,
  totalMs: 0,
};
