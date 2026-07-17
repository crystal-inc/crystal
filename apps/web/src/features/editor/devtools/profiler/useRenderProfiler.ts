/**
 * The DATA layer for the DEV-only render profiler overlay. Owns every live signal
 * the overlay paints: the metrics-bus + backend subscriptions, the LoAF observer,
 * the recording / spike / threshold / selected-frame state, and the 10Hz DOM
 * refresh that reduces the rolling window into a single {@link OverlayView}. Split
 * out of `RenderProfilerOverlay` so the container is a thin presentational shell.
 *
 * To stay cheap it SAMPLES every frame into refs but only recomputes the view at
 * ~10Hz (a `setInterval`), and paints the sparkline into a `<canvas>` (whose ref
 * it exposes) rather than per-bar DOM.
 */

import { useRef, useState, useCallback } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { readInstrumentation } from '@repo/renderer/render-core/renderInstrumentation';
import {
  FRAME_BUDGET_MS,
  computeFrameTimeStats,
  computePassBreakdown,
  computeTsStageBreakdown,
  computeFrameBudgetSplit,
  computeAvgBudgetSplit,
  computeCurrentFrameSummary,
  laneReadout,
  loafStats,
  captureSpike,
  pushBounded,
  serializeNdjson,
  type ProfilerFrame,
  type SpikeCapture,
  type FrameBudgetSplit,
  type PassBreakdown,
  type TsStageBreakdown,
  type CurrentFrameSummary,
  type LaneReadout,
  type LoafEntry,
  type LoafStats,
} from './profilerReducers';
import {
  subscribeFrameMetrics,
  subscribeProfilerBackend,
  getProfilerBackend,
  setDebugTilesOverlay,
  getDebugTilesOverlay,
  setPhantomCheckOverlay,
  getPhantomCheckOverlay,
  type ProfilerBackend,
} from './frameMetricsBus';
import { saveFile } from '@/shared/utils/saveFile';
import { paintSparkline } from './paintSparkline';

/** Rolling sparkline window (frames) — ~2.5s at 60fps. */
const WINDOW_FRAMES = 150;
/** Rolling average window for the breakdowns + avg budget bar (frames). */
export const AVG_FRAMES = 30;
/** DOM-refresh cadence (ms) — sample every frame, repaint at ~10Hz. */
const REFRESH_MS = 100;
/** Max recorded frames before the oldest are dropped (OOM guard). */
const RECORD_CAP = 10_000;
/** Max pinned spikes kept. */
const SPIKE_CAP = 20;
/** Max recent LoAF entries kept in the lane. */
const LOAF_CAP = 12;

/** A snapshot of the derived views the DOM renders, computed at the refresh tick. */
export interface OverlayView {
  frameMs: number[];
  p50: number;
  p95: number;
  max: number;
  overBudget: number;
  current: PassBreakdown;
  avg: PassBreakdown;
  tsCurrent: TsStageBreakdown;
  tsAvg: TsStageBreakdown;
  budgetCurrent: FrameBudgetSplit;
  budgetAvg: FrameBudgetSplit;
  summary: CurrentFrameSummary | null;
  lanes: LaneReadout[];
  /** The GPU-submit proxy (ms) — `flushSubmitUs / 1000` of the latest frame. */
  gpuSubmitMs: number;
  loaf: LoafStats;
  recentLoaf: LoafEntry[];
  last: ProfilerFrame | null;
  /** Max `blankVisibleTiles` over the window — content seen MISSING (peak). */
  blankPeak: number;
  /** Tile cache hit-rate over the window (hits / (hits+misses)); 1 = all cached. */
  cacheHitRate: number;
  /** Current blit stretch (live/bake); 1.0 = sharp, >1 = blurry. Last frame. */
  blitStretch: number;
  /** Peak blit stretch over the window — worst (blurriest) frame. */
  blitStretchPeak: number;
}

const EMPTY_VIEW: OverlayView = {
  frameMs: [],
  p50: 0,
  p95: 0,
  max: 0,
  overBudget: 0,
  current: { segments: [], totalMicros: 0 },
  avg: { segments: [], totalMicros: 0 },
  tsCurrent: { segments: [], totalMs: 0 },
  tsAvg: { segments: [], totalMs: 0 },
  budgetCurrent: { dtMs: 0, wasmRenderMs: 0, tsEngineMs: 0, browserGapMs: 0 },
  budgetAvg: { dtMs: 0, wasmRenderMs: 0, tsEngineMs: 0, browserGapMs: 0 },
  summary: null,
  lanes: [],
  gpuSubmitMs: 0,
  loaf: { count: 0, maxDurationMs: 0, totalBlockingMs: 0 },
  recentLoaf: [],
  last: null,
  blankPeak: 0,
  cacheHitRate: 1,
  blitStretch: 1,
  blitStretchPeak: 1,
};

/** The full live state the overlay container renders from. */
export interface RenderProfilerState {
  open: boolean;
  backend: ProfilerBackend;
  view: OverlayView;
  spikes: SpikeCapture[];
  recording: boolean;
  recordCount: number;
  debugTiles: boolean;
  phantomCheck: boolean;
  /** Sticky last CHECKED phantom-pixel count; `null` = enabled but not measured yet. */
  lastPhantomPixels: number | null;
  thresholdMs: number;
  selectedFrame: ProfilerFrame | null;
  /** The sparkline canvas ref — the tick paints into it; the container mounts it. */
  sparkRef: React.RefObject<HTMLCanvasElement | null>;
  // actions
  close: () => void;
  setThreshold: (ms: number) => void;
  onSparkClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  startRecording: () => void;
  stopRecording: () => void;
  setSelectedFrame: (frame: ProfilerFrame | null) => void;
  toggleDebugTiles: (checked: boolean) => void;
  togglePhantomCheck: (checked: boolean) => void;
}

export function useRenderProfiler(): RenderProfilerState {
  const [open, setOpen] = useState(false);
  const [backend, setBackend] = useState<ProfilerBackend>(getProfilerBackend());
  const [view, setView] = useState<OverlayView>(EMPTY_VIEW);
  const [spikes, setSpikes] = useState<SpikeCapture[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordCount, setRecordCount] = useState(0);
  const [debugTiles, setDebugTiles] = useState(getDebugTilesOverlay());
  const [phantomCheck, setPhantomCheck] = useState(getPhantomCheckOverlay());
  // STICKY last phantom-probe result: the probe runs only on at-rest frames, so
  // most frames carry `phantomChecked === 0`. Holding the last CHECKED value stops
  // the readout flickering to "off"/0 between probe frames. `null` = enabled but
  // not measured yet ("measuring…"); reset to null when the toggle goes off.
  const [lastPhantomPixels, setLastPhantomPixels] = useState<number | null>(null);
  const [thresholdMs, setThresholdMs] = useState(FRAME_BUDGET_MS);
  // A FROZEN frame the user clicked in the sparkline (or a spike row) — drives the
  // paint-breakdown drill-down panel. Null = nothing selected (panel hidden). The
  // captured `ProfilerFrame` is a stable object, so it keeps showing its breakdown
  // even after the live window has rolled past it.
  const [selectedFrame, setSelectedFrame] = useState<ProfilerFrame | null>(null);

  // Live state held in refs — written every frame, read at the 10Hz tick.
  const windowRef = useRef<ProfilerFrame[]>([]);
  const recordRef = useRef<ProfilerFrame[]>([]);
  const recordDroppedRef = useRef(0);
  const recordingRef = useRef(false);
  const thresholdRef = useRef(thresholdMs);
  const originRef = useRef<number | null>(null);
  const sparkRef = useRef<HTMLCanvasElement | null>(null);
  const openRef = useRef(open);
  const loafRef = useRef<LoafEntry[]>([]);

  // The live threshold for the per-frame spike check + the 10Hz tick. Updated
  // through the slider handler (never during render, per react-hooks/refs).
  const setThreshold = useCallback((ms: number) => {
    thresholdRef.current = ms;
    setThresholdMs(ms);
  }, []);

  // Toggle hotkey: Cmd/Ctrl+Shift+P (no clash — plain P is the pen tool).
  useMountEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'P' || e.key === 'p')) {
        e.preventDefault();
        setOpen((v) => {
          const next = !v;
          openRef.current = next;
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // LoAF observer — captures recent long-animation-frame entries (the browser's
  // own "what blocked main thread"). Graceful no-op where unsupported.
  useMountEffect(() => {
    if (
      typeof PerformanceObserver === 'undefined' ||
      !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')
    ) {
      return;
    }
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const e = entry as PerformanceEntry & { duration: number; blockingDuration?: number };
        loafRef.current.push({ durationMs: e.duration, blockingDurationMs: e.blockingDuration ?? 0 });
      }
      if (loafRef.current.length > LOAF_CAP) {
        loafRef.current.splice(0, loafRef.current.length - LOAF_CAP);
      }
    });
    try {
      observer.observe({ type: 'long-animation-frame', buffered: true } as PerformanceObserverInit);
    } catch {
      // ignore — observer type unsupported at runtime.
    }
    return () => observer.disconnect();
  });

  // Subscribe to the metrics bus + backend, accumulate into refs. Runs once;
  // the heavy DOM work happens on the throttled tick below, not here.
  useMountEffect(() => {
    const offBackend = subscribeProfilerBackend(setBackend);
    const offFrames = subscribeFrameMetrics((frame) => {
      if (originRef.current === null) originRef.current = frame.timestampMs;
      // STICKY phantom: only refresh the readout on a frame that actually RAN the
      // probe (`phantomChecked === 1`); other frames keep the last value rather
      // than reverting the display to "off".
      if (frame.snapshot.phantomChecked === 1) {
        setLastPhantomPixels(frame.snapshot.phantomPixels);
      }
      // Rolling window for the live views.
      const w = windowRef.current;
      w.push(frame);
      if (w.length > WINDOW_FRAMES) w.splice(0, w.length - WINDOW_FRAMES);
      // Spike capture (uses the live threshold ref so the slider takes effect now).
      const spike = captureSpike(frame, originRef.current, thresholdRef.current);
      if (spike) {
        setSpikes((prev) => {
          const next = [spike, ...prev];
          return next.length > SPIKE_CAP ? next.slice(0, SPIKE_CAP) : next;
        });
      }
      // Recording buffer (bounded).
      if (recordingRef.current) {
        const { buffer, dropped } = pushBounded(recordRef.current, frame, RECORD_CAP);
        recordRef.current = buffer;
        recordDroppedRef.current += dropped;
      }
    });
    return () => {
      offBackend();
      offFrames();
    };
  });

  // 10Hz DOM refresh: recompute the derived views from the window ref + the
  // worker instrumentation snapshot + the LoAF buffer, and paint the sparkline.
  // Only runs while open (no work when the overlay is hidden).
  useMountEffect(() => {
    const tick = (): void => {
      if (!openRef.current) return;
      const frames = windowRef.current;
      const ft = computeFrameTimeStats(frames, thresholdRef.current);
      const avgFrames = frames.slice(-AVG_FRAMES);
      const last = frames.length ? frames[frames.length - 1]! : null;
      const instr = readInstrumentation();
      const flushSubmitMs = last ? last.snapshot.flushSubmitUs / 1000 : 0;
      // Tile-health signals over the window: peak BLANK visible tiles (content the
      // user saw missing — the "tiles wait for interaction" symptom) and the tile
      // cache HIT-RATE (a low rate = eviction churn / constant re-raster). Both are
      // invisible in the per-pass timings; they're the headline correctness signals.
      let blankPeak = 0;
      let hits = 0;
      let misses = 0;
      let blitStretchPeak = 1;
      for (const f of frames) {
        if (f.snapshot.blankVisibleTiles > blankPeak) blankPeak = f.snapshot.blankVisibleTiles;
        hits += f.snapshot.cacheHits;
        misses += f.snapshot.cacheMisses;
        const s = f.snapshot.blitStretchMilli / 1000;
        if (s > blitStretchPeak) blitStretchPeak = s;
      }
      const cacheHitRate = hits + misses > 0 ? hits / (hits + misses) : 1;
      const blitStretch = last ? last.snapshot.blitStretchMilli / 1000 : 1;
      setView({
        frameMs: ft.frameMs,
        p50: ft.stats.p50,
        p95: ft.stats.p95,
        max: ft.stats.max,
        overBudget: ft.overBudgetCount,
        current: computePassBreakdown(last ? [last.snapshot] : []),
        avg: computePassBreakdown(avgFrames.map((f) => f.snapshot)),
        tsCurrent: computeTsStageBreakdown(last ? [last] : []),
        tsAvg: computeTsStageBreakdown(avgFrames),
        budgetCurrent: last
          ? computeFrameBudgetSplit(last)
          : { dtMs: 0, wasmRenderMs: 0, tsEngineMs: 0, browserGapMs: 0 },
        budgetAvg: computeAvgBudgetSplit(avgFrames),
        summary: last ? computeCurrentFrameSummary(last) : null,
        lanes: [
          laneReadout('image-decode', instr.imageDecode),
          laneReadout('font-bake', instr.fontWorker),
        ],
        gpuSubmitMs: flushSubmitMs,
        loaf: loafStats(loafRef.current),
        recentLoaf: [...loafRef.current],
        last,
        blankPeak,
        cacheHitRate,
        blitStretch,
        blitStretchPeak,
      });
      if (recordingRef.current) setRecordCount(recordRef.current.length);
      paintSparkline(sparkRef.current, ft.frameMs, thresholdRef.current);
    };
    const id = window.setInterval(tick, REFRESH_MS);
    return () => window.clearInterval(id);
  });

  const close = useCallback(() => {
    openRef.current = false;
    setOpen(false);
  }, []);

  // Click a sparkline bar → freeze that frame for the paint-breakdown drill-down.
  // Maps the click's x-fraction across the canvas to an index in the live window
  // (read at click time), then captures that stable `ProfilerFrame`.
  const onSparkClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const frames = windowRef.current;
    if (frames.length === 0) return;
    const width = e.currentTarget.clientWidth;
    if (width <= 0) return;
    const fraction = Math.min(0.999, Math.max(0, e.nativeEvent.offsetX / width));
    const index = Math.min(frames.length - 1, Math.floor(fraction * frames.length));
    setSelectedFrame(frames[index] ?? null);
  }, []);

  const startRecording = useCallback(() => {
    recordRef.current = [];
    recordDroppedRef.current = 0;
    recordingRef.current = true;
    setRecording(true);
    setRecordCount(0);
  }, []);

  const stopRecording = useCallback(() => {
    recordingRef.current = false;
    setRecording(false);
    const frames = recordRef.current;
    if (frames.length === 0) return;
    const ndjson = serializeNdjson(frames);
    void saveFile(
      ndjson,
      `render-metrics-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson`,
      'application/x-ndjson',
    );
  }, []);

  const toggleDebugTiles = useCallback((checked: boolean) => {
    setDebugTiles(checked);
    setDebugTilesOverlay(checked);
  }, []);

  const togglePhantomCheck = useCallback((checked: boolean) => {
    setPhantomCheck(checked);
    setPhantomCheckOverlay(checked);
    // Clear the sticky readout so re-enabling shows "measuring…" until the first
    // at-rest probe, not a stale value.
    if (!checked) setLastPhantomPixels(null);
  }, []);

  return {
    open,
    backend,
    view,
    spikes,
    recording,
    recordCount,
    debugTiles,
    phantomCheck,
    lastPhantomPixels,
    thresholdMs,
    selectedFrame,
    sparkRef,
    close,
    setThreshold,
    onSparkClick,
    startRecording,
    stopRecording,
    setSelectedFrame,
    toggleDebugTiles,
    togglePhantomCheck,
  };
}
