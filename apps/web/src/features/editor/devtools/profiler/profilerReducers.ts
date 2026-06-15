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

import type { FrameMetricsSnapshot } from '@repo/renderer';
import { latencyStats, type LatencyStats } from '@repo/renderer/render-core/flipGateMetrics';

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
  /** Inter-frame delta since the previous sample (ms; `0` on the first). */
  deltaMs: number;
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
 * The 11 per-pass µs fields, in paint order, with stable colours. `tile_paint`
 * (the big one) gets the most saturated hue so the dominant pass reads at a glance.
 * The order matches render-core's pre-pass → tile-paint → blit → submit pipeline.
 */
export const PASS_DESCRIPTORS: readonly PassDescriptor[] = [
  { key: 'reindexUs', label: 'reindex', color: '#7c7cff' },
  { key: 'decodeUs', label: 'decode', color: '#5fb3b3' },
  { key: 'instanceSnapshotUs', label: 'instance', color: '#6699cc' },
  { key: 'textLayoutUs', label: 'text', color: '#9b59b6' },
  { key: 'effectBakeUs', label: 'effect_bake', color: '#e67e22' },
  { key: 'tilePaintUs', label: 'tile_paint', color: '#e74c3c' },
  { key: 'blitVisibleUs', label: 'blit_visible', color: '#2ecc71' },
  { key: 'blitBackdropUs', label: 'blit_backdrop', color: '#27ae60' },
  { key: 'blitChromeUs', label: 'blit_chrome', color: '#16a085' },
  { key: 'flushSubmitUs', label: 'flush_submit', color: '#f1c40f' },
  { key: 'delta_apply', label: 'delta_apply', color: '#95a5a6' },
] as const;

/**
 * Read a pass's µs from a snapshot. `delta_apply` is the synthetic key for
 * `deltaApplyUs` (the delta-apply pass is reported separately from the render
 * passes by render-core but is shown alongside them in the breakdown).
 */
export function passMicros(snapshot: FrameMetricsSnapshot, pass: PassDescriptor): number {
  if (pass.key === 'delta_apply') return snapshot.deltaApplyUs;
  const v = snapshot[pass.key];
  return typeof v === 'number' ? v : 0;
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
  const frameMs = frames.map((f) => f.snapshot.totalFrameUs / 1000);
  let overBudget = 0;
  for (const ms of frameMs) if (ms > budgetMs) overBudget++;
  return { frameMs, stats: latencyStats(frameMs), overBudgetCount: overBudget };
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
  const frameMs = frame.snapshot.totalFrameUs / 1000;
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
 * Serialize recorded frames to NDJSON — one JSON object per line, each the flat
 * `{ t, dt, ...snapshot }` of a frame (timestamp `t` ms, inter-frame delta `dt`
 * ms, then every snapshot field). Newline-terminated lines, no trailing blank
 * line beyond the final newline, so it streams cleanly into jq / a log analyzer.
 */
export function serializeNdjson(frames: readonly ProfilerFrame[]): string {
  return frames
    .map((f) =>
      JSON.stringify({ t: f.timestampMs, dt: f.deltaMs, ...f.snapshot }),
    )
    .join('\n');
}
