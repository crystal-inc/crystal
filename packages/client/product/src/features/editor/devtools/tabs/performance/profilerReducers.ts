import { type DevWorkTimingBatch } from '@repo/shared';
/**
 * PURE reducers for the DEV-only render-core perf overlay (profiler). They turn a
 * rolling window of per-frame {@link FrameMetricsSnapshot}s (each tagged with the
 * JS timestamp + rAF inter-frame delta the engine sink supplied) into the three
 * derived views the overlay paints — the windowed frame-time stats, the per-pass
 * breakdown, the spike captures — plus the NDJSON record serialization.
 *
 * Everything here is PURE (no DOM, no React, no Performance API) so it can be
 * unit-tested against synthetic snapshots. The overlay component is the only DOM;
 * its math lives here. The percentile + min/max math is REUSED from the renderer's
 * `flipGateMetrics` (`latencyStats`) so the overlay and the flip gate agree on the
 * same nearest-rank-with-interpolation definition.
 */

import type { FrameMetricsSnapshot, PaintBreakdown } from '@repo/renderer';
import {
  WAKE_SOURCES,
  ZERO_WAKE_ATTRIBUTION,
} from '@repo/renderer/render-core/RenderCoreCanvasEngine';
import { INTERACTION_OPS } from '@repo/renderer';
import type {
  FrameMetricsCapabilities,
  FrameMetricsSample,
  StageTiming,
  GpuFrameTiming,
  InputLatencySample,
  InteractionEventCost,
  InteractionOp,
  TsEngineCounters,
  TsEngineTiming,
  WakeAttribution,
  WakeSource,
} from '@repo/renderer/render-core/RenderCoreCanvasEngine';
import type { WorkerLaneSnapshot } from '@repo/renderer/render-core/instrumentation/renderInstrumentation';
import {
  latencyStats,
  type LatencyStats,
  type LoafEntry,
} from '@repo/renderer/render-core/instrumentation/flipGateMetrics';

/** 60fps frame budget (ms) — the over-budget threshold + the graph reference line. */
export const FRAME_BUDGET_MS = 16.7;

/**
 * One captured frame: the render-core snapshot plus the two JS-side timings the
 * sink supplies — the sample timestamp and the rAF inter-frame delta. This is the
 * unit the rolling window, the record buffer, and the NDJSON export all carry.
 */
export interface ProfilerFrame {
  snapshot: FrameMetricsSnapshot;
  /** `performance.now()` at the read-back (ms). */
  timestampMs: number;
  /** Inter-SAMPLE delta since the previous sample (ms; `0` on the first). */
  deltaMs: number;
  /**
   * Did this tick produce a frame? Samples arrive for every tick of the drive
   * loop, so an awake-but-idle canvas is visible as ticks that rendered nothing.
   * On such a tick the `snapshot` still carries the LAST COMPLETED frame's
   * numbers — every reducer that sums render work skips them, or the same frame
   * would be counted once per tick that followed it.
   *
   * Optional so a synthetic frame (a test, a pinned spike) reads as rendered.
   */
  rendered?: boolean;
  nativeObservation?: FrameMetricsSample['nativeObservation'];
  /**
   * What the host these numbers came from actually measures. Absent on a
   * synthetic frame, and read as the in-process meaning.
   */
  frameMetrics?: FrameMetricsCapabilities;
  /**
   * GPU timings that became ready during this tick. Each carries the id of the
   * frame it timed, which is NOT this one — a query answers late.
   */
  gpu?: readonly GpuFrameTiming[];
  /** What each pointer event routed on this tick cost, and what it triggered. */
  interactions?: readonly InteractionEventCost[];
  /** DEV JS work, including queue wait and post-release writes outside rAF. */
  workTiming?: DevWorkTimingBatch;
  /**
   * Input→paint latencies that resolved on this tick, confirmed against painted
   * pixels. Empty on most ticks — a mark resolves on the frame that shows it.
   */
  latency?: readonly InputLatencySample[];
  /**
   * WHY this frame ran, by source. The question the canvas's failure to sleep
   * could not be asked before: six wake channels exist and nothing recorded
   * which one fired.
   */
  wake?: WakeAttribution;
  /**
   * The long-animation-frame entries that started in this sample's interval —
   * the browser's own account of what blocked the main thread, joined to the
   * frame it blocked rather than left in a separate list to be eyeballed.
   */
  loaf?: readonly TimedLoafEntry[];
  /**
   * The TS-engine per-stage timings (ms) the shell measured around this frame's
   * own work — serialize / viewport / chrome / presence / background + their Σ.
   * Optional so a frame published before the foundation landed (or a synthetic
   * test frame) degrades to "no ts-engine cost" rather than throwing.
   */
  tsEngine?: TsEngineTiming;
  /**
   * The TS-engine per-frame COUNTERS — what the shell's stages did, chiefly the
   * geometry fixpoint's output. Optional on the same terms as `tsEngine`.
   */
  tsCounters?: TsEngineCounters;
}

/**
 * The ONE place an engine metrics sample becomes a profiler frame. A spread, on
 * purpose: a field added to the sample reaches the overlay and the export
 * without anyone remembering to list it here, which is the failure this whole
 * module's parity contract exists to prevent.
 */
export function profilerFrameFromSample(
  sample: FrameMetricsSample,
): ProfilerFrame {
  return { ...sample };
}

/** The all-zero TS-engine timing — used when a frame carries no `tsEngine`. */
const ZERO_TS_ENGINE: TsEngineTiming = {
  graphBindMs: 0,
  pollMs: 0,
  flushMs: 0,
  systemsMs: 0,
  systems: [],
  geometryStages: [],
  serializeMs: 0,
  viewportMs: 0,
  chromeMs: 0,
  presenceMs: 0,
  backgroundMs: 0,
  totalMs: 0,
};

/** The all-zero counters — used when a frame carries no `tsCounters`. */
const ZERO_TS_COUNTERS: TsEngineCounters = {
  geometryPatches: 0,
  geometryPasses: 0,
  geometryNonConvergence: 0,
};

/** Read a frame's `tsEngine` timing, defaulting to all-zero when absent. */
export function frameTsEngine(frame: ProfilerFrame): TsEngineTiming {
  return frame.tsEngine ?? ZERO_TS_ENGINE;
}

/** Read a frame's `tsCounters`, defaulting to all-zero when absent. */
export function frameTsCounters(frame: ProfilerFrame): TsEngineCounters {
  return frame.tsCounters ?? ZERO_TS_COUNTERS;
}

/** The in-process meaning — what a frame that declares nothing is read as. */
const IN_PROCESS_METRICS: FrameMetricsCapabilities = {
  rendererCostMeasured: true,
  frameIntervalMeaning: 'paint-interval',
};

/** What the host that produced `frame` measures. */
export function frameMetricsCapabilities(
  frame: ProfilerFrame,
): FrameMetricsCapabilities {
  return frame.frameMetrics ?? IN_PROCESS_METRICS;
}

/** Read a frame's wake attribution, defaulting to all-zero when absent. */
export function frameWake(frame: ProfilerFrame): WakeAttribution {
  return frame.wake ?? ZERO_WAKE_ATTRIBUTION;
}

/** Does this sample carry fresh renderer work? Synchronous hosts render on the shell tick. */
export function frameRendered(frame: ProfilerFrame): boolean {
  return frame.nativeObservation?.core ?? frame.rendered !== false;
}

/** The frames in `frames` whose tick actually rendered. */
export function renderedFrames(
  frames: readonly ProfilerFrame[],
): ProfilerFrame[] {
  return frames.filter(frameRendered);
}

/** The newest frame that actually rendered, or `null` if none did. */
export function lastRenderedFrame(
  frames: readonly ProfilerFrame[],
): ProfilerFrame | null {
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i]!;
    if (frameRendered(frame)) return frame;
  }
  return null;
}

/**
 * The µs field a pass reads — either a real `FrameMetricsSnapshot` numeric field
 * or the synthetic `'delta_apply'` key (mapped to `deltaApplyUs`, shown alongside
 * the render passes even though render-core reports it separately).
 */
export type PassKey = keyof FrameMetricsSnapshot | 'delta_apply';

/** A single render pass: its wire field, a short label, and the colour to paint it. */
export interface PassDescriptor {
  /** The `FrameMetricsSnapshot` µs field this pass reads (or `'delta_apply'`). */
  key: PassKey;
  /** Short label shown in the breakdown bar + legend. */
  label: string;
  /** Stable hue (CSS colour) for the stacked segment + legend swatch. */
  color: string;
}

/**
 * The per-pass µs fields, in paint order, with stable colours: 10 render passes,
 * then the opt-in phantom probe, then the synthetic `delta_apply` (12 total).
 * `tile_paint` (the big one) gets the most saturated hue so the dominant pass reads
 * at a glance. The order matches render-core's pre-pass → tile-paint → blit → submit
 * pipeline.
 */
export const PASS_DESCRIPTORS: readonly PassDescriptor[] = [
  { key: 'reindexUs', label: 'reindex', color: '#7c7cff' },
  { key: 'decodeUs', label: 'decode', color: '#5fb3b3' },
  { key: 'instanceSnapshotUs', label: 'instance', color: '#6699cc' },
  { key: 'textLayoutUs', label: 'text', color: '#9b59b6' },
  // The instance `characters`-override text pass. DISJOINT from `text` since the
  // Rust side split them — listing only `text` would lose this one entirely.
  { key: 'overrideTextUs', label: 'text_override', color: '#8e6bb0' },
  { key: 'tilePaintUs', label: 'tile_paint', color: '#e74c3c' },
  { key: 'blitVisibleUs', label: 'blit_visible', color: '#2ecc71' },
  { key: 'blitChromeUs', label: 'blit_chrome', color: '#16a085' },
  { key: 'flushSubmitUs', label: 'flush_submit', color: '#f1c40f' },
  // The four post-frame steps the audit flagged and nobody timed.
  { key: 'assetUpgradeUs', label: 'asset_upgrade', color: '#d98880' },
  { key: 'evictionUs', label: 'eviction', color: '#af7ac5' },
  { key: 'housekeepingUs', label: 'housekeeping', color: '#85929e' },
  { key: 'stalenessUs', label: 'staleness', color: '#5d6d7e' },
  // Opt-in phantom-pixel probe — its own pass so enabling it never inflates
  // `tile_paint`. 0 (a no-width segment) when the toggle is off.
  { key: 'phantomUs', label: 'phantom', color: '#e84393' },
  { key: 'delta_apply', label: 'delta_apply', color: '#95a5a6' },
] as const;

/**
 * Read a pass's µs from a snapshot. `delta_apply` is the synthetic key for
 * `deltaApplyUs` (the delta-apply pass is reported separately from the render
 * passes by render-core but is shown alongside them in the breakdown).
 */
export function passMicros(
  snapshot: FrameMetricsSnapshot,
  pass: PassDescriptor,
): number {
  if (pass.key === 'delta_apply') return snapshot.deltaApplyUs;
  const v = snapshot[pass.key];
  return typeof v === 'number' ? v : 0;
}

/**
 * The TRUE render cost (µs) = Σ of every pass — what the main thread actually spent
 * rendering THIS frame. UNLIKE `totalFrameUs`, which is a wall-to-wall timer that
 * also counts the idle gap BEFORE a render-on-demand wake frame: after an idle
 * sleep, `totalFrameUs` can read 700 ms while the frame did 0.4 ms of real work.
 * Spike detection, the over-budget count, and the headline all key off THIS so an
 * idle-wake frame is never mistaken for jank (forensics: it over-counted ~90%).
 */
export function renderCostUs(snapshot: FrameMetricsSnapshot): number {
  let sum = 0;
  for (const pass of PASS_DESCRIPTORS) sum += passMicros(snapshot, pass);
  return sum;
}

/** One pass's contribution to a (set of) frame(s): label, colour, µs, and %-of-total. */
export interface PassBreakdownSegment {
  label: string;
  color: string;
  /** Microseconds (summed over the frames, if a window). */
  micros: number;
  /** Fraction in [0, 1] of the breakdown's total µs (0 when total is 0). */
  fraction: number;
}

/** A full per-pass breakdown: every pass segment + the summed total µs. */
export interface PassBreakdown {
  segments: PassBreakdownSegment[];
  /** Σ of every pass's µs (the breakdown denominator — NOT `totalFrameUs`). */
  totalMicros: number;
}

/**
 * Reduce one or more snapshots to the per-pass breakdown: each pass's summed µs +
 * its fraction of the SUM-OF-PASSES total. The denominator is the sum of the pass
 * µs (not `totalFrameUs`, which includes glue slop) so the fractions add to 1 —
 * the bar is a clean stacked decomposition of the measured passes.
 */
export function computePassBreakdown(
  snapshots: readonly FrameMetricsSnapshot[],
): PassBreakdown {
  const micros = PASS_DESCRIPTORS.map((pass) =>
    snapshots.reduce((sum, s) => sum + passMicros(s, pass), 0),
  );
  const totalMicros = micros.reduce((a, b) => a + b, 0);
  const segments = PASS_DESCRIPTORS.map((pass, i) => ({
    label: pass.label,
    color: pass.color,
    micros: micros[i]!,
    fraction: totalMicros > 0 ? micros[i]! / totalMicros : 0,
  }));
  return { segments, totalMicros };
}

/** The windowed frame-time readout (ms) — p50/p95/max + over-budget count. */
export interface FrameTimeStats {
  /** Per-frame `totalFrameUs / 1000` (ms) over the window — the sparkline series. */
  frameMs: number[];
  /** p50 / p95 / max / min / mean of `frameMs` (reuses `latencyStats`). */
  stats: LatencyStats;
  /** Frames in the window whose `frameMs` exceeded the budget (the red bars). */
  overBudgetCount: number;
  /** Samples in the window — one per tick of the drive loop. */
  tickCount: number;
  /** Ticks in the window that produced a frame. */
  renderedCount: number;
}

/**
 * Reduce a window of frames to the frame-time readout: the per-frame ms series,
 * its p50/p95/max (via the shared `latencyStats`), and the over-budget count. The
 * series feeds the sparkline; the stats feed the readout line.
 */
export function computeFrameTimeStats(
  frames: readonly ProfilerFrame[],
  budgetMs: number = FRAME_BUDGET_MS,
): FrameTimeStats {
  // RENDER COST (Σ passes), NOT `totalFrameUs` — the latter counts the pre-frame
  // idle gap on render-on-demand wake frames and would paint them red as false jank.
  // Only ticks that RENDERED contribute: an idle tick carries the previous
  // frame's snapshot, and counting it would charge that frame again.
  const rendered = renderedFrames(frames);
  const frameMs = rendered.map((f) => renderCostUs(f.snapshot) / 1000);
  let overBudget = 0;
  for (const ms of frameMs) if (ms > budgetMs) overBudget++;
  return {
    frameMs,
    stats: latencyStats(frameMs),
    overBudgetCount: overBudget,
    tickCount: frames.length,
    renderedCount: rendered.length,
  };
}

/**
 * Reduce the native renderer's presented-frame intervals without duplicating a
 * snapshot that was observed by more than one shell tick. Unlike render cost,
 * this answers what reached the screen: a cheap renderer can still have a long
 * queue/apply stall before the next drawable is presented.
 *
 * Hosts without the native present block return an empty series. Falling back
 * to `deltaMs` here would reintroduce the render-on-demand idle-gap illusion.
 */
export function computePresentedFrameTimeStats(
  frames: readonly ProfilerFrame[],
  budgetMs: number = FRAME_BUDGET_MS,
): FrameTimeStats {
  const observedFrames = new Set<number>();
  const frameMs: number[] = [];

  for (const frame of frames) {
    const present = frame.snapshot.nativePresent;
    if (
      frame.nativeObservation?.core === false ||
      present == null ||
      present.presentedFrames <= 0 ||
      present.presentToPresentMs <= 0 ||
      observedFrames.has(present.presentedFrames)
    ) {
      continue;
    }
    observedFrames.add(present.presentedFrames);
    frameMs.push(present.presentToPresentMs);
  }

  let overBudget = 0;
  for (const ms of frameMs) if (ms > budgetMs) overBudget += 1;

  return {
    frameMs,
    stats: latencyStats(frameMs),
    overBudgetCount: overBudget,
    tickCount: frames.length,
    renderedCount: frameMs.length,
  };
}

/** A frozen over-budget frame, with its dominant passes for the spike list. */
export interface SpikeCapture {
  /** `performance.now()` of the spike frame (ms). */
  timestampMs: number;
  /** Seconds since the first observed frame (for the "@ +12.3s" label). */
  relativeSeconds: number;
  /** The spike frame's total time (ms) — `totalFrameUs / 1000`. */
  frameMs: number;
  /** The full snapshot (recorded so the export carries the whole frame). */
  snapshot: FrameMetricsSnapshot;
  /** The top passes by µs (descending), for the one-line cause summary. */
  topPasses: { label: string; micros: number }[];
}

/**
 * Decide whether `frame` is a spike (over `thresholdMs`) and, if so, build its
 * capture: the relative timestamp + the dominant passes (top `topN` by µs). Pure
 * — the overlay calls this per frame and pushes the non-null results into a bounded
 * pinned list. `originMs` is the first observed frame's timestamp (for the relative
 * "@ +Ns" label). Returns `null` for an on-budget frame.
 */
export function captureSpike(
  frame: ProfilerFrame,
  originMs: number,
  thresholdMs: number = FRAME_BUDGET_MS,
  topN = 4,
): SpikeCapture | null {
  // An idle tick carries the previous frame's snapshot — pinning it would report
  // the same spike once per tick that followed it.
  if (!frameRendered(frame)) return null;
  // Spike = real RENDER COST over budget, NOT `totalFrameUs` (which counts the idle
  // gap on a render-on-demand wake → would pin a 700ms "spike" that did ~0 work).
  const frameMs = renderCostUs(frame.snapshot) / 1000;
  if (frameMs <= thresholdMs) return null;
  const topPasses = PASS_DESCRIPTORS.map((pass) => ({
    label: pass.label,
    micros: passMicros(frame.snapshot, pass),
  }))
    .filter((p) => p.micros > 0)
    .sort((a, b) => b.micros - a.micros)
    .slice(0, topN);
  return {
    timestampMs: frame.timestampMs,
    relativeSeconds: Math.max(0, (frame.timestampMs - originMs) / 1000),
    frameMs,
    snapshot: frame.snapshot,
    topPasses,
  };
}

/**
 * Push `frame` onto a bounded ring of frames, dropping the oldest when over
 * `cap`. Returns the next array + how many were dropped THIS push (0 or 1). The
 * record buffer uses this so a long recording can't OOM. Pure — the caller owns
 * the running dropped-count accumulation.
 */
export function pushBounded<T>(
  buffer: readonly T[],
  item: T,
  cap: number,
): { buffer: T[]; dropped: number } {
  if (cap <= 0) return { buffer: [], dropped: 1 };
  const next = [...buffer, item];
  if (next.length <= cap) return { buffer: next, dropped: 0 };
  const overflow = next.length - cap;
  return { buffer: next.slice(overflow), dropped: overflow };
}

/**
 * The record schema version carried by every exported and streamed frame. Bump
 * it when a field changes MEANING (v2: `deltaMs` became the inter-TICK delta
 * rather than the inter-PAINT one, and the record became the whole frame).
 */
export const PROFILER_RECORD_VERSION = 2;

/** One exported frame: the whole {@link ProfilerFrame} plus its schema version. */
export type ProfilerFrameRecord = ProfilerFrame & { v: number };

/**
 * The ONE record shape the profiler emits — to the NDJSON export and to the
 * live stream alike.
 *
 * A spread of the whole frame, deliberately. The previous export listed its
 * fields by hand and so answered fewer questions than the overlay it came from;
 * an offline reader could only subtract, which is how a 20-second recording
 * produced 101 ms of unexplained time per frame. A field added to the frame is
 * exported by existing, not by being remembered here.
 */
export function profilerFrameRecord(frame: ProfilerFrame): ProfilerFrameRecord {
  return { v: PROFILER_RECORD_VERSION, ...frame };
}

/**
 * Serialize recorded frames to NDJSON — one whole {@link ProfilerFrameRecord}
 * per line. Newline-separated, no trailing blank line, so it streams cleanly
 * into jq / a log analyzer.
 */
export function serializeNdjson(frames: readonly ProfilerFrame[]): string {
  return frames.map((f) => JSON.stringify(profilerFrameRecord(f))).join('\n');
}

// ── v2: frame-budget split ───────────────────────────────────────────────────

/** Re-export the LoAF reducer + shapes so the overlay imports them from one place. */
export {
  loafStats,
  type LoafEntry,
  type LoafStats,
} from '@repo/renderer/render-core/instrumentation/flipGateMetrics';

/**
 * A LoAF entry carrying the start time needed to attribute it to a FRAME.
 *
 * The renderer's `LoafEntry` is durations only, which is all the flip gate's
 * pass/fail arithmetic needs. Attribution is a profiler concern and lives here
 * rather than widening the shared shape for a consumer that has no use for it.
 */
export interface TimedLoafEntry extends LoafEntry {
  /** The animation frame's start, on the same clock as `ProfilerFrame.timestampMs`. */
  startTimeMs: number;
}

/**
 * Split `pending` at `timestampMs`: the entries that started at or before this
 * sample belong to it, the rest wait for the next one. Pure, so the overlay's
 * joining logic is testable without a `PerformanceObserver`.
 */
export function partitionLoafForFrame(
  pending: readonly TimedLoafEntry[],
  timestampMs: number,
): { attributed: TimedLoafEntry[]; remaining: TimedLoafEntry[] } {
  const attributed: TimedLoafEntry[] = [];
  const remaining: TimedLoafEntry[] = [];
  for (const entry of pending) {
    if (entry.startTimeMs <= timestampMs) attributed.push(entry);
    else remaining.push(entry);
  }
  return { attributed, remaining };
}

/**
 * The three buckets a frame's real rAF budget (`dt`, ms) splits into — so the
 * user sees WHERE the frame's time went at a glance:
 *
 *   - `wasmRenderMs` — render-core's whole `render()` (`totalFrameUs / 1000`).
 *   - `tsEngineMs`   — the shell's per-frame JS work (`tsEngine.totalMs`).
 *   - `browserGapMs` — `dt − wasm − ts`, clamped ≥0 = React / event handling /
 *                      GPU-wait / general browser overhead the profiler can't see.
 *
 * A large `browserGapMs` is the signal "the cost is NOT our render" — it's the
 * browser/GPU. `dtMs` is the denominator the stacked bar normalizes against.
 */
export interface FrameBudgetSplit {
  /** The inter-tick budget (ms) — the bar's total width. */
  dtMs: number;
  /**
   * render-core `render()` time (ms), or `null` where the host does not measure
   * it. NULL IS NOT ZERO: on the IPC host `render()` posts a frame to a thread
   * that paints on its own schedule, so a zero there would read as "the renderer
   * is free" and send the reader looking anywhere else.
   */
  wasmRenderMs: number | null;
  /** TS-engine shell work (ms) — Σ of the `tsEngine` stages. */
  tsEngineMs: number;
  /** Unexplained remainder (ms, clamped ≥0) — browser / event / GPU-wait. */
  browserGapMs: number;
  /**
   * What `dtMs` describes on the host this frame came from. `'commit-cadence'`
   * is the honest-but-unhelpful case: a host with its own render thread that has
   * not reported its frame interval yet. Once it does, the bar switches to
   * `'present-to-present'` — the canvas's real frame.
   */
  intervalMeaning: 'paint-interval' | 'commit-cadence' | 'present-to-present';
}

/**
 * Split one frame's rAF budget into the wasm-render / ts-engine / browser-gap
 * buckets. Pure. The gap is clamped at 0 so measurement slop (the three measured
 * costs slightly exceeding `dt`) never paints a negative segment. When `dt` is 0
 * (the first frame, no delta yet) every bucket is 0 — the bar renders empty
 * rather than dividing by zero.
 */
export function computeFrameBudgetSplit(
  frame: ProfilerFrame,
): FrameBudgetSplit {
  const capabilities = frameMetricsCapabilities(frame);
  // On a host whose render loop is a thread of its own, the shell's inter-tick
  // delta is the COMMIT CADENCE, and normalizing a bar against it would compare
  // the shell's work to a budget that is not the canvas's. Present-to-present is
  // that host's real frame interval, so it is the denominator wherever it exists.
  const present = frame.snapshot.nativePresent?.presentToPresentMs ?? 0;
  const useCanvasFrame =
    capabilities.frameIntervalMeaning === 'commit-cadence' && present > 0;
  const dtMs = useCanvasFrame ? present : Math.max(0, frame.deltaMs);
  // A tick that rendered nothing spent nothing in render-core, whatever its
  // (previous frame's) snapshot still says. A host that does not measure the
  // renderer at all reports null, not zero.
  const wasmRenderMs = !capabilities.rendererCostMeasured
    ? null
    : frameRendered(frame)
      ? frame.snapshot.totalFrameUs / 1000
      : 0;
  const tsEngineMs = frameTsEngine(frame).totalMs;
  const browserGapMs = Math.max(0, dtMs - (wasmRenderMs ?? 0) - tsEngineMs);
  return {
    dtMs,
    wasmRenderMs,
    tsEngineMs,
    browserGapMs,
    intervalMeaning: useCanvasFrame
      ? 'present-to-present'
      : capabilities.frameIntervalMeaning,
  };
}

/**
 * The same three-bucket split over a WINDOW of frames — each bucket is the MEAN
 * across the frames (so the avg bar is comparable to the current bar). Empty
 * window → all zeros.
 */
export function computeAvgBudgetSplit(
  frames: readonly ProfilerFrame[],
): FrameBudgetSplit {
  if (frames.length === 0) return EMPTY_BUDGET_SPLIT;
  const acc = { dtMs: 0, wasmRenderMs: 0, tsEngineMs: 0, browserGapMs: 0 };
  // Unmeasured stays unmeasured across a window: averaging a null as zero would
  // manufacture the very "renderer is free" reading this split exists to avoid.
  let measured = true;
  let intervalMeaning: FrameBudgetSplit['intervalMeaning'] = 'paint-interval';
  for (const f of frames) {
    const s = computeFrameBudgetSplit(f);
    acc.dtMs += s.dtMs;
    acc.wasmRenderMs += s.wasmRenderMs ?? 0;
    acc.tsEngineMs += s.tsEngineMs;
    acc.browserGapMs += s.browserGapMs;
    if (s.wasmRenderMs === null) measured = false;
    intervalMeaning = s.intervalMeaning;
  }
  const n = frames.length;
  return {
    dtMs: acc.dtMs / n,
    wasmRenderMs: measured ? acc.wasmRenderMs / n : null,
    tsEngineMs: acc.tsEngineMs / n,
    browserGapMs: acc.browserGapMs / n,
    intervalMeaning,
  };
}

/** The all-zero split — an empty window, on a host that measures everything. */
export const EMPTY_BUDGET_SPLIT: FrameBudgetSplit = {
  dtMs: 0,
  wasmRenderMs: 0,
  tsEngineMs: 0,
  browserGapMs: 0,
  intervalMeaning: 'paint-interval',
};

// ── v2: ts-engine per-stage breakdown ────────────────────────────────────────

/** The `TsEngineTiming` fields that are a millisecond number, minus the total. */
export type TsStageKey = Exclude<
  {
    [K in keyof TsEngineTiming]: TsEngineTiming[K] extends number ? K : never;
  }[keyof TsEngineTiming],
  'totalMs'
>;

/** A `TsEngineTiming` stage that maps to a labelled, coloured bucket. */
export interface TsStageDescriptor {
  /** The `TsEngineTiming` ms field this stage reads. */
  key: TsStageKey;
  /** Short label for the breakdown bar + legend. */
  label: string;
  /** Stable hue for the stacked segment + legend swatch. */
  color: string;
}

/**
 * The TS-engine stages, in the order the frame runs them: the four that happen
 * BEFORE the push sequence, then the push sequence itself. `systems` is one
 * segment here and drills down through {@link computeSystemBreakdown} — the bar
 * is a decomposition of the frame, and the systems pass is one phase of it.
 */
export const TS_STAGE_DESCRIPTORS: readonly TsStageDescriptor[] = [
  { key: 'graphBindMs', label: 'graph-bind', color: '#c0392b' },
  { key: 'pollMs', label: 'poll', color: '#e67e22' },
  { key: 'flushMs', label: 'flush', color: '#f39c12' },
  { key: 'systemsMs', label: 'systems', color: '#27ae60' },
  { key: 'serializeMs', label: 'serialize', color: '#8e44ad' },
  { key: 'viewportMs', label: 'viewport', color: '#2980b9' },
  { key: 'chromeMs', label: 'chrome', color: '#16a085' },
  { key: 'presenceMs', label: 'presence', color: '#d35400' },
  { key: 'backgroundMs', label: 'background', color: '#7f8c8d' },
] as const;

/** One TS-stage's contribution: label, colour, ms, and %-of-ts-total. */
export interface TsStageSegment {
  label: string;
  color: string;
  /** Milliseconds (summed over the frames, if a window). */
  ms: number;
  /** Fraction in [0, 1] of the ts-engine total (0 when total is 0). */
  fraction: number;
}

/** A full ts-engine breakdown: every stage segment + the summed total ms. */
export interface TsStageBreakdown {
  segments: TsStageSegment[];
  /** Σ of every stage's ms. */
  totalMs: number;
}

/**
 * Reduce one or more frames to the TS-engine per-stage breakdown: each stage's
 * summed ms + its fraction of the SUM-OF-STAGES total (so the fractions add to 1
 * and the bar is a clean decomposition of the measured stages).
 */
export function computeTsStageBreakdown(
  frames: readonly ProfilerFrame[],
): TsStageBreakdown {
  const ms = TS_STAGE_DESCRIPTORS.map((stage) =>
    frames.reduce((sum, f) => sum + frameTsEngine(f)[stage.key], 0),
  );
  const totalMs = ms.reduce((a, b) => a + b, 0);
  const segments = TS_STAGE_DESCRIPTORS.map((stage, i) => ({
    label: stage.label,
    color: stage.color,
    ms: ms[i]!,
    fraction: totalMs > 0 ? ms[i]! / totalMs : 0,
  }));
  return { segments, totalMs };
}

/**
 * A named sub-stage summed over a window: a registered system, or one stage of
 * the geometry fixpoint.
 *
 * Rows rather than coloured segments, because the set is not fixed — the systems
 * are whatever the composition root registered, and a palette keyed by position
 * would recolour every row the day one is added.
 */
export interface NamedStageRow {
  name: string;
  /** Summed milliseconds over the frames. */
  ms: number;
  /** Fraction in [0, 1] of the rows' total (0 when the total is 0). */
  fraction: number;
}

/** Sum a per-frame stage list over a window into descending named rows. */
function stageRows(
  frames: readonly ProfilerFrame[],
  read: (timing: TsEngineTiming) => readonly StageTiming[],
): NamedStageRow[] {
  const totals = new Map<string, number>();
  for (const frame of frames) {
    for (const stage of read(frameTsEngine(frame))) {
      totals.set(stage.name, (totals.get(stage.name) ?? 0) + stage.ms);
    }
  }
  let total = 0;
  for (const ms of totals.values()) total += ms;
  return [...totals]
    .map(([name, ms]) => ({ name, ms, fraction: total > 0 ? ms / total : 0 }))
    .sort((a, b) => b.ms - a.ms);
}

/**
 * Per-system milliseconds over a window, descending. This is the drill-down
 * behind the `systems` segment — without it the bar can only say the systems
 * pass is slow, which is where the previous investigation into this frame ran
 * out of data.
 */
export function computeSystemBreakdown(
  frames: readonly ProfilerFrame[],
): NamedStageRow[] {
  return stageRows(frames, (timing) => timing.systems);
}

/**
 * Per-stage milliseconds of the geometry fixpoint over a window, descending —
 * the split of the largest system on a document with text.
 */
export function computeGeometryStageBreakdown(
  frames: readonly ProfilerFrame[],
): NamedStageRow[] {
  return stageRows(frames, (timing) => timing.geometryStages);
}

// ── frame attribution (how much of the frame the pass list explains) ─────────

/**
 * How much of render-core's frame the pass list actually accounts for.
 *
 * `unattributedFrameUs` is stamped by Rust as `total_frame_us − Σ(pass timers)`.
 * It is NOT a pass and must never join `PASS_DESCRIPTORS`: it is derived from
 * `totalFrameUs`, so adding it would count the frame twice AND re-import that
 * timer's idle-wake inflation into `renderCostUs`, which exists to avoid it.
 *
 * A large share here is the profiler admitting its own pass list is incomplete —
 * the drift defence, made visible instead of absorbed.
 */
export interface FrameAttribution {
  /** Σ of the measured passes (µs). */
  attributedUs: number;
  /** What no pass claimed (µs), as stamped by render-core. */
  unattributedUs: number;
  /** `totalFrameUs` (µs) — the wall-to-wall frame timer. */
  totalUs: number;
  /** Unattributed share in [0, 1] (0 when the frame took no time). */
  fraction: number;
}

/** Reduce one snapshot to its attributed / unattributed split. */
export function computeFrameAttribution(
  snapshot: FrameMetricsSnapshot,
): FrameAttribution {
  const attributedUs = renderCostUs(snapshot);
  const unattributedUs = snapshot.unattributedFrameUs;
  const totalUs = snapshot.totalFrameUs;
  return {
    attributedUs,
    unattributedUs,
    totalUs,
    fraction: totalUs > 0 ? unattributedUs / totalUs : 0,
  };
}

// ── input→paint latency ──────────────────────────────────────────────────────

/**
 * The latencies that resolved on this frame's tick, confirmed against painted
 * pixels rather than frame boundaries.
 *
 * A list, because a mark resolves on whichever later frame actually shows it —
 * which is the quantity being measured, not an artefact of the plumbing. Empty
 * on most ticks.
 */
export function frameLatency(
  frame: ProfilerFrame,
): readonly InputLatencySample[] {
  return frame.latency ?? [];
}

/** Every latency sample across a window, oldest first. */
export function windowLatencySamples(
  frames: readonly ProfilerFrame[],
): InputLatencySample[] {
  const samples: InputLatencySample[] = [];
  for (const frame of frames) samples.push(...frameLatency(frame));
  return samples;
}

/**
 * Should this frame arm a capture? `true` when a CONFIRMED latency crossed the
 * threshold.
 *
 * Confirmed only, on purpose: an unconfirmed sample says the probe could not
 * read the screen, which is a fact about the instrument rather than about the
 * tool being slow, and retaining a window around it would fill the recording
 * with the profiler's own failures.
 */
export function latencySpikeMs(
  frame: ProfilerFrame,
  thresholdMs: number,
): number | null {
  let worst: number | null = null;
  for (const sample of frameLatency(frame)) {
    if (sample.kind !== 'pixel-confirmed') continue;
    if (sample.latencyMs <= thresholdMs) continue;
    if (worst === null || sample.latencyMs > worst) worst = sample.latencyMs;
  }
  return worst;
}

// ── per-event interaction cost ───────────────────────────────────────────────

/** One event type's cost across a window: how long, and what it did. */
export interface InteractionCostRow {
  /** `pointermove` / `pointerdown` / … paired with the handler that owned it. */
  label: string;
  /** Events of this kind in the window. */
  events: number;
  /** p50 / p95 / max of `routeMs` over them. */
  stats: LatencyStats;
  /** Mean runs of each counted operation PER EVENT. */
  opsPerEvent: Readonly<Partial<Record<InteractionOp, number>>>;
}

/**
 * Reduce a window's routed events to one row per `type × handler`, worst first.
 *
 * Per event, not per frame, and averaged per event rather than summed: the
 * claim this exists to test is about what ONE `pointermove` does. A per-frame
 * total would hide a handler deriving the scene three times behind a frame that
 * happened to route one event.
 */
export function computeInteractionCosts(
  frames: readonly ProfilerFrame[],
): InteractionCostRow[] {
  const byLabel = new Map<
    string,
    { ms: number[]; ops: Map<InteractionOp, number> }
  >();
  for (const frame of frames) {
    for (const cost of frame.interactions ?? []) {
      const label = cost.handler ? `${cost.type} · ${cost.handler}` : cost.type;
      const bucket = byLabel.get(label) ?? {
        ms: [] as number[],
        ops: new Map<InteractionOp, number>(),
      };
      bucket.ms.push(cost.routeMs);
      for (const op of INTERACTION_OPS) {
        const runs = cost.ops[op] ?? 0;
        if (runs > 0) bucket.ops.set(op, (bucket.ops.get(op) ?? 0) + runs);
      }
      byLabel.set(label, bucket);
    }
  }
  const rows: InteractionCostRow[] = [];
  for (const [label, bucket] of byLabel) {
    const opsPerEvent: Partial<Record<InteractionOp, number>> = {};
    for (const [op, total] of bucket.ops)
      opsPerEvent[op] = total / bucket.ms.length;
    rows.push({
      label,
      events: bucket.ms.length,
      stats: latencyStats(bucket.ms),
      opsPerEvent,
    });
  }
  return rows.sort((a, b) => b.stats.p95 - a.stats.p95);
}

// ── GPU timing ───────────────────────────────────────────────────────────────

/**
 * The newest GPU timing a window carries, with what it actually is.
 *
 * A timer query answers a frame or two after the frame it timed, so these
 * arrive on a later sample than the work they describe — `frameId` and
 * `lagFrames` on the sample say which frame each belongs to. For a headline the
 * newest one is what you want; do NOT read it as "this frame's GPU cost".
 *
 * `measured` separates a real `EXT_disjoint_timer_query_webgl2` reading from the
 * submit-to-next-loop-entry BOUND taken where the extension is missing. The
 * bound contains GPU plus compositor plus idle, so calling it a measurement
 * would overstate the GPU every time the canvas is quiet.
 */
export interface GpuReadout {
  /** Milliseconds, or `null` when nothing has resolved. */
  gpuMs: number | null;
  /** `true` only for a real timer-query reading. */
  measured: boolean;
  /** How far behind the current frame this sample is. */
  lagFrames: number;
  /** Samples that resolved across the window. */
  samples: number;
}

/** The all-quiet readout — no GPU timing in this window. */
export const EMPTY_GPU_READOUT: GpuReadout = {
  gpuMs: null,
  measured: false,
  lagFrames: 0,
  samples: 0,
};

/**
 * Reduce a window's GPU samples to the newest reading plus a sample count.
 *
 * TWO SOURCES, one readout. The web host resolves timings on a channel and hands
 * them to the sample, several at a time and a frame or two late. The native host
 * has already measured its own and rides the number on the frame snapshot. Both
 * use GPU timestamps, but they measure different intervals. A web timer query
 * surrounds submitted GPU work; native's empty command-buffer markers also
 * surround CPU preparation gaps before submission. Native is therefore an
 * upper bound on GPU work, not a directly comparable GPU execution measurement.
 */
export function computeGpuReadout(
  frames: readonly ProfilerFrame[],
): GpuReadout {
  let newest: GpuFrameTiming | null = null;
  let samples = 0;
  for (const frame of frames) {
    for (const timing of frame.gpu ?? []) {
      samples += 1;
      if (!newest || timing.frameId >= newest.frameId) newest = timing;
    }
    const native = frame.snapshot.nativeGpu;
    if (
      frame.nativeObservation?.gpu !== false &&
      native &&
      native.gpuMs !== null
    ) {
      samples += 1;
      if (!newest || native.frameId >= newest.frameId) {
        newest = {
          kind: 'measured',
          method: 'metal-command-buffer',
          frameId: native.frameId,
          lagFrames: native.lagFrames,
          gpuMs: native.gpuMs,
        };
      }
    }
  }
  if (!newest) return { ...EMPTY_GPU_READOUT, samples };
  return {
    gpuMs: newest.gpuMs,
    measured: newest.kind === 'measured' && newest.method === 'timer-query',
    lagFrames: newest.lagFrames,
    samples,
  };
}

// ── wake attribution (why this frame ran) ────────────────────────────────────

/** One wake source's counts for a window: who signalled, who woke, who resynced. */
export interface WakeRow {
  source: WakeSource;
  /** `signalStateChange` calls — the loop re-diffed. */
  signalled: number;
  /** Calls that ARMED a new frame — the loop was asleep and this started it. */
  woke: number;
  /** Whole-scene `markAll()` resyncs — O(scene), unlike a signal. */
  markAll: number;
}

/**
 * Sum wake attribution over a window into one row per source that did anything,
 * ordered by the renderer's own `WAKE_SOURCES` vocabulary so a source added
 * later appears here without this file being edited.
 *
 * The three counts stay apart on purpose. A source that signals an
 * already-running loop kept it awake; it did not wake it, and one number cannot
 * say both. A `markAll` is not comparable to either — it re-derives every node
 * where a signal re-runs a diff.
 */
export function computeWakeRows(frames: readonly ProfilerFrame[]): WakeRow[] {
  const rows = new Map<WakeSource, WakeRow>();
  for (const frame of frames) {
    const wake = frameWake(frame);
    for (const source of WAKE_SOURCES) {
      const signalled = wake.signalled[source] ?? 0;
      const woke = wake.woke[source] ?? 0;
      const markAll = wake.markAll[source] ?? 0;
      if (signalled === 0 && woke === 0 && markAll === 0) continue;
      const row = rows.get(source) ?? {
        source,
        signalled: 0,
        woke: 0,
        markAll: 0,
      };
      row.signalled += signalled;
      row.woke += woke;
      row.markAll += markAll;
      rows.set(source, row);
    }
  }
  return WAKE_SOURCES.filter((source) => rows.has(source)).map(
    (source) => rows.get(source)!,
  );
}

/** Window totals across every source — the headline above the rows. */
export function computeWakeTotals(frames: readonly ProfilerFrame[]): {
  signalled: number;
  woke: number;
  markAll: number;
} {
  let signalled = 0;
  let woke = 0;
  let markAll = 0;
  for (const frame of frames) {
    const wake = frameWake(frame);
    signalled += wake.signalledTotal;
    woke += wake.wokeTotal;
    markAll += wake.markAllTotal;
  }
  return { signalled, woke, markAll };
}

// ── geometry fixpoint readout ────────────────────────────────────────────────

/**
 * What the geometry fixpoint produced — the current frame's output plus how
 * often it produced anything across the window.
 *
 * The window fraction is the point of the readout. One frame writing patches is
 * ordinary (something moved); a scene nobody is touching writing patches on
 * every frame is a loop, because each write bumps the graph version, which the
 * next poll reads as dirty, which runs the fixpoint again. `patchFrames` over
 * `frames` is that loop, visible without a profiler trace.
 */
export interface GeometryReadout {
  /** Nodes patched on the latest frame. */
  patches: number;
  /** Fixpoint passes on the latest frame (0 = it did not run). */
  passes: number;
  /** Non-convergence diagnostics on the latest frame. */
  nonConvergence: number;
  /** Frames in the window that wrote at least one patch. */
  patchFrames: number;
  /** Frames in the window. */
  frames: number;
}

/** The all-quiet readout — no frames observed yet. */
export const EMPTY_GEOMETRY_READOUT: GeometryReadout = {
  patches: 0,
  passes: 0,
  nonConvergence: 0,
  patchFrames: 0,
  frames: 0,
};

/**
 * Reduce a window of frames to the geometry readout: the newest frame's three
 * counters, plus how many frames in the window wrote a patch at all.
 */
export function computeGeometryReadout(
  frames: readonly ProfilerFrame[],
): GeometryReadout {
  const last = frames.at(-1);
  if (!last) return EMPTY_GEOMETRY_READOUT;
  const current = frameTsCounters(last);
  let patchFrames = 0;
  for (const frame of frames) {
    if (frameTsCounters(frame).geometryPatches > 0) patchFrames += 1;
  }
  return {
    patches: current.geometryPatches,
    passes: current.geometryPasses,
    nonConvergence: current.geometryNonConvergence,
    patchFrames,
    frames: frames.length,
  };
}

// ── v2: worker-lane backed-up detection ──────────────────────────────────────

/** Queue depth at or above which a worker lane is flagged "backed up" (red). */
export const LANE_BACKED_UP_THRESHOLD = 2;

/** A worker lane's UI-ready readout: its snapshot + whether it's backed up. */
export interface LaneReadout {
  /** The lane's display label (e.g. `'image-decode'`). */
  label: string;
  /** The raw lane snapshot (active / peak / completed / last+max ms). */
  lane: WorkerLaneSnapshot;
  /** `true` when `active >= LANE_BACKED_UP_THRESHOLD` — the lane is congested. */
  backedUp: boolean;
}

/**
 * Decide whether a worker lane is backed up: `active` in-flight tasks at or above
 * {@link LANE_BACKED_UP_THRESHOLD}. A backed-up lane is the "this worker is the
 * bottleneck" signal the overlay highlights.
 */
export function isLaneBackedUp(
  lane: WorkerLaneSnapshot,
  threshold: number = LANE_BACKED_UP_THRESHOLD,
): boolean {
  return lane.active >= threshold;
}

/** Build a {@link LaneReadout} from a label + snapshot (backed-up computed). */
export function laneReadout(
  label: string,
  lane: WorkerLaneSnapshot,
  threshold: number = LANE_BACKED_UP_THRESHOLD,
): LaneReadout {
  return { label, lane, backedUp: isLaneBackedUp(lane, threshold) };
}

// ── v2: current-vs-avg current-frame summary ─────────────────────────────────

/** The dominant render pass of a frame: its label + ms (0 when no pass ran). */
export interface DominantPass {
  label: string;
  ms: number;
}

/**
 * The headline numbers for the CURRENT frame — its `dt`, total render time, and
 * dominant pass — shown large at the top of the overlay (the v1 overlay only
 * surfaced the 30f average, which the user couldn't read per-frame).
 */
export interface CurrentFrameSummary {
  /** The sample's inter-tick delta (ms). */
  dtMs: number;
  /** Did this tick produce a frame? `false` = the loop woke and rendered nothing. */
  rendered: boolean;
  /** render-core `render()` wall-to-wall timer (ms) — `totalFrameUs / 1000`. NOTE:
   *  counts the idle gap before a render-on-demand wake; for "is this jank?" read
   *  `renderCostMs` instead. Kept as the frame INTERVAL readout. `null` where the
   *  host does not measure the renderer. */
  totalFrameMs: number | null;
  /** The TRUE main-thread render cost (ms) = Σ passes — the honest "did this frame
   *  do expensive work?" number, free of the idle-wake over-count. `null` where the
   *  host does not measure the renderer: a zero there would read as "free". */
  renderCostMs: number | null;
  /** TS-engine shell work (ms). */
  tsEngineMs: number;
  /** The single most expensive render pass this frame. */
  dominant: DominantPass;
}

/**
 * Reduce one frame to its headline summary: dt, total render ms, ts-engine ms,
 * and the dominant render pass (the largest-µs pass, `{ label: '—', ms: 0 }` when
 * every pass is zero). Pure — the overlay calls it on the latest window frame.
 */
export function computeCurrentFrameSummary(
  frame: ProfilerFrame,
): CurrentFrameSummary {
  // An idle tick did no render work; its snapshot belongs to an earlier frame.
  const rendered = frameRendered(frame);
  // A host that does not measure the renderer has no render cost to report —
  // and reporting zero would say the renderer was free, which is the one wrong
  // answer available.
  const measured = frameMetricsCapabilities(frame).rendererCostMeasured;
  let dominant: DominantPass = { label: '—', ms: 0 };
  if (rendered && measured) {
    for (const pass of PASS_DESCRIPTORS) {
      const ms = passMicros(frame.snapshot, pass) / 1000;
      if (ms > dominant.ms) dominant = { label: pass.label, ms };
    }
  }
  return {
    dtMs: Math.max(0, frame.deltaMs),
    rendered,
    totalFrameMs: !measured
      ? null
      : rendered
        ? frame.snapshot.totalFrameUs / 1000
        : 0,
    renderCostMs: !measured
      ? null
      : rendered
        ? renderCostUs(frame.snapshot) / 1000
        : 0,
    tsEngineMs: frameTsEngine(frame).totalMs,
    dominant,
  };
}

// ── paint breakdown (per-kind + per-op drill-down) ───────────────────────────

/** One paint-breakdown field that maps to a labelled, grouped row. */
export interface PaintFieldDescriptor {
  /** The `PaintBreakdown` field this row reads. */
  key: keyof PaintBreakdown;
  /** Short label shown in the drill-down panel. */
  label: string;
}

/**
 * The 11 per-KIND shape counters, in `NodeType` order. These say WHICH node kinds
 * the paint pass drew this frame — the "what's on screen" half of a `tile_paint`
 * spike's explanation.
 */
export const PAINT_KIND_DESCRIPTORS: readonly PaintFieldDescriptor[] = [
  { key: 'rect', label: 'rect' },
  { key: 'frame', label: 'frame' },
  { key: 'ellipse', label: 'ellipse' },
  { key: 'line', label: 'line' },
  { key: 'arrow', label: 'arrow' },
  { key: 'path', label: 'path' },
  { key: 'slice', label: 'slice' },
  { key: 'section', label: 'section' },
  { key: 'image', label: 'image' },
  { key: 'instance', label: 'instance' },
  { key: 'text', label: 'text' },
] as const;

/**
 * The 9 per-OP draw counters. These say WHAT the painted shapes cost — fills,
 * strokes, glyph runs, image draws, clips, shadows, blur layers — the "why is it
 * expensive" half. A solid rect is cheap; the same rect with a gradient, a stroke,
 * a clip, and a drop shadow bumps four op counters.
 */
export const PAINT_OP_DESCRIPTORS: readonly PaintFieldDescriptor[] = [
  { key: 'solidFills', label: 'solid_fills' },
  { key: 'gradientFills', label: 'gradient_fills' },
  { key: 'strokes', label: 'strokes' },
  { key: 'glyphRuns', label: 'glyph_runs' },
  { key: 'imageDraws', label: 'image_draws' },
  { key: 'clips', label: 'clips' },
  { key: 'dropShadows', label: 'drop_shadows' },
  { key: 'innerShadows', label: 'inner_shadows' },
  { key: 'blurLayers', label: 'blur_layers' },
] as const;

/** One drilled-down paint row: label + summed count over the frame(s). */
export interface PaintBreakdownRow {
  label: string;
  count: number;
}

/**
 * The drill-down view of the paint pass: the non-zero per-kind + per-op rows
 * (descending by count), plus the two totals. `nonZero` filters so the panel shows
 * only what actually drew — a frame with 3 rects lists `rect: 3`, not 20 zero rows.
 */
export interface PaintBreakdownSummary {
  /** Per-kind shape rows (non-zero, descending). */
  kinds: PaintBreakdownRow[];
  /** Per-op draw rows (non-zero, descending). */
  ops: PaintBreakdownRow[];
  /** Σ of every per-kind count (shapes painted). */
  totalShapes: number;
  /** Σ of every per-op count (draw operations). */
  totalOps: number;
}

/**
 * Reduce one or more snapshots' `paint` blocks to the drill-down summary: each
 * non-zero per-kind + per-op counter summed over the frames, sorted descending,
 * plus the two totals. Pure — the overlay calls it on the clicked frame (or the
 * window) to explain WHAT the paint pass drew. The full (incl. zero) data is always
 * in the NDJSON stream via `serializeNdjson`; this is just the UI-facing reduction.
 */
export function summarizePaintBreakdown(
  snapshots: readonly FrameMetricsSnapshot[],
): PaintBreakdownSummary {
  const sum = (key: keyof PaintBreakdown): number =>
    snapshots.reduce((acc, s) => acc + s.paint[key], 0);
  const rows = (
    descriptors: readonly PaintFieldDescriptor[],
  ): PaintBreakdownRow[] =>
    descriptors
      .map((d) => ({ label: d.label, count: sum(d.key) }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count);
  const kinds = rows(PAINT_KIND_DESCRIPTORS);
  const ops = rows(PAINT_OP_DESCRIPTORS);
  return {
    kinds,
    ops,
    totalShapes: kinds.reduce((a, r) => a + r.count, 0),
    totalOps: ops.reduce((a, r) => a + r.count, 0),
  };
}
