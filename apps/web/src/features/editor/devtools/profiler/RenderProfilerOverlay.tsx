/**
 * DEV-only live render-core perf overlay (v2). Mounted at the editor canvas root
 * behind an `import.meta.env.DEV` gate (stripped from prod). Toggled with
 * Cmd/Ctrl+Shift+P.
 *
 * It subscribes to the frame-metrics bus (fed by the engine sink) and the
 * worker-instrumentation snapshot, and shows, live, in clear sections:
 *
 *   1. CURRENT frame — large: this frame's `dt` + total render ms + dominant pass,
 *      with the rolling p50/p95/max as secondary (the v1 overlay only surfaced the
 *      30f average, which couldn't be read per-frame).
 *   2. BUDGET — the key view: a stacked bar splitting the real `dt` budget into
 *      `wasm-render` / `ts-engine` / `browser-gap` (current + rolling avg). A large
 *      gap means the cost is browser/GPU, NOT our render.
 *   3. PER-PASS + TS-STAGES — the wasm per-pass breakdown AND the ts-engine
 *      per-stage breakdown (current + avg), so the dominant pass/stage reads at a
 *      glance.
 *   4. THREADS / LoAF — compact lanes: Main, Image-decode + Font-bake workers
 *      (queue depth + last/avg ms, highlighted when backed up), GPU (flush-submit),
 *      and a LoAF lane listing recent long animation frames (the browser's own
 *      "what blocked main thread").
 *   5. COUNTERS / VRAM, SPIKES, RECORD.
 *
 * The header bar is pointer-DRAGGABLE; its position is clamped to the viewport and
 * persisted to localStorage. To stay cheap it SAMPLES every frame into refs but
 * only re-renders the DOM at ~10Hz (a `setInterval`), and paints the sparkline into
 * a tiny `<canvas>` rather than per-bar DOM. Under the PixiJS kill-switch (no
 * render-core metrics) it shows a "render-core not active" notice.
 */

import { useRef, useState, useCallback, type ReactNode } from 'react';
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
  renderCostUs,
  summarizePaintBreakdown,
  type ProfilerFrame,
  type SpikeCapture,
  type FrameBudgetSplit,
  type PassBreakdown,
  type TsStageBreakdown,
  type CurrentFrameSummary,
  type LaneReadout,
  type LoafEntry,
  type LoafStats,
  type PaintBreakdownSummary,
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

/** Rolling sparkline window (frames) — ~2.5s at 60fps. */
const WINDOW_FRAMES = 150;
/** Rolling average window for the breakdowns + avg budget bar (frames). */
const AVG_FRAMES = 30;
/** DOM-refresh cadence (ms) — sample every frame, repaint at ~10Hz. */
const REFRESH_MS = 100;
/** Max recorded frames before the oldest are dropped (OOM guard). */
const RECORD_CAP = 10_000;
/** Max pinned spikes kept. */
const SPIKE_CAP = 20;
/** Max recent LoAF entries kept in the lane. */
const LOAF_CAP = 12;
/** Sparkline canvas dims (CSS px). */
const SPARK_W = 320;
const SPARK_H = 44;
/** Panel width (px) — used by the drag clamp. */
const PANEL_W = 380;
/** localStorage key for the persisted panel position. */
const POS_KEY = 'render-profiler-pos';

/** Colours for the budget bar's three buckets. */
const BUDGET_COLORS = {
  wasm: '#e74c3c',
  ts: '#8e44ad',
  gap: '#34495e',
} as const;

interface PanelPos {
  x: number;
  y: number;
}

/** Read the persisted panel position; defaults to the top-right corner. */
function loadPanelPos(): PanelPos {
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PanelPos>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPos(parsed.x, parsed.y);
      }
    }
  } catch {
    // ignore — fall through to the default corner.
  }
  return clampPos(window.innerWidth - PANEL_W - 8, 8);
}

/** Clamp a position so the panel header stays on-screen. */
function clampPos(x: number, y: number): PanelPos {
  const maxX = Math.max(0, window.innerWidth - PANEL_W);
  const maxY = Math.max(0, window.innerHeight - 32);
  return { x: Math.min(Math.max(0, x), maxX), y: Math.min(Math.max(0, y), maxY) };
}

/** A snapshot of the derived views the DOM renders, computed at the refresh tick. */
interface OverlayView {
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

export function RenderProfilerOverlay() {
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
  const [pos, setPos] = useState<PanelPos | null>(null);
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
  const posRef = useRef<PanelPos | null>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  // The live threshold for the per-frame spike check + the 10Hz tick. Updated
  // through the slider handler (never during render, per react-hooks/refs).
  const setThreshold = useCallback((ms: number) => {
    thresholdRef.current = ms;
    setThresholdMs(ms);
  }, []);

  // Load the persisted panel position once on mount (window dims are read here,
  // not during render, so SSR / a 0×0 jsdom window doesn't throw).
  useMountEffect(() => {
    const p = loadPanelPos();
    posRef.current = p;
    setPos(p);
  });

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

  // ── Drag the header to reposition ─────────────────────────────────────────
  const onHeaderPointerDown = useCallback((e: React.PointerEvent) => {
    const start = posRef.current ?? { x: 0, y: 0 };
    dragRef.current = { dx: e.clientX - start.x, dy: e.clientY - start.y };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }, []);

  const onHeaderPointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = clampPos(e.clientX - drag.dx, e.clientY - drag.dy);
    posRef.current = next;
    setPos(next);
  }, []);

  const onHeaderPointerUp = useCallback((e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    const p = posRef.current;
    if (p) {
      try {
        window.localStorage.setItem(POS_KEY, JSON.stringify(p));
      } catch {
        // ignore — persistence is best-effort.
      }
    }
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
    const blob = new Blob([ndjson], { type: 'application/x-ndjson' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `render-metrics-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  if (!open) return null;

  const isRenderCore = backend === 'render-core';
  const panelStyle: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y, width: PANEL_W }
    : { right: 8, top: 8, width: PANEL_W };

  return (
    <div
      role="dialog"
      aria-label="Render profiler"
      style={panelStyle}
      className="absolute z-50 rounded-md border border-border bg-background/95 font-mono text-xs text-foreground shadow-lg backdrop-blur"
    >
      {/* Draggable header */}
      <div
        aria-label="Profiler drag handle"
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        className="flex cursor-move items-center justify-between rounded-t-md border-b border-border bg-black/20 px-3 py-1.5 select-none"
      >
        <span className="font-semibold">render profiler</span>
        <button
          type="button"
          aria-label="Close profiler"
          className="text-foreground-muted hover:text-foreground"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            openRef.current = false;
            setOpen(false);
          }}
        >
          ✕
        </button>
      </div>

      <div className="max-h-[80vh] overflow-y-auto overscroll-contain p-3">
        {!isRenderCore ? (
          <p className="text-foreground-muted">
            render-core not active ({backend}). Per-pass metrics are only available
            under the render-core backend.
          </p>
        ) : (
          <>
            {/* 1 — CURRENT frame (prominent) */}
            <CurrentFramePanel
              summary={view.summary}
              p50={view.p50}
              p95={view.p95}
              max={view.max}
              budgetMs={thresholdMs}
            />

            {/* 1b — frame-time sparkline (click a bar → paint-breakdown drill-down) */}
            <section className="mb-3">
              <canvas
                ref={sparkRef}
                width={SPARK_W}
                height={SPARK_H}
                style={{ width: '100%', height: SPARK_H }}
                onClick={onSparkClick}
                title="Click a bar to drill into that frame's paint breakdown"
                className="cursor-pointer rounded bg-black/20"
              />
              <div className="mt-0.5 flex items-center justify-between text-foreground-muted">
                <span>
                  over budget ({thresholdMs.toFixed(1)}ms): {view.overBudget}/{view.frameMs.length}
                </span>
                <span className="text-[10px] opacity-60">click a bar → breakdown</span>
              </div>
              {selectedFrame && (
                <PaintBreakdownPanel
                  frame={selectedFrame}
                  onClose={() => setSelectedFrame(null)}
                />
              )}
            </section>

            {/* 1c — TILE HEALTH (correctness, not timing): blank-on-screen + cache hit-rate */}
            <section className="mb-3 border-t border-border pt-2">
              <div className="mb-1 flex items-center justify-between">
                <span className="font-semibold">tiles (correctness)</span>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-[10px] text-foreground-muted">
                    <input
                      type="checkbox"
                      checked={debugTiles}
                      onChange={(e) => {
                        setDebugTiles(e.target.checked);
                        setDebugTilesOverlay(e.target.checked);
                      }}
                    />
                    tile outlines
                  </label>
                  {/* General phantom-pixel probe: cached tile ≠ clean re-bake =
                      trail/ghost. Opt-in (costly per-tile re-bake + read-back). */}
                  <label className="flex items-center gap-1 text-[10px] text-foreground-muted">
                    <input
                      type="checkbox"
                      checked={phantomCheck}
                      onChange={(e) => {
                        setPhantomCheck(e.target.checked);
                        setPhantomCheckOverlay(e.target.checked);
                        // Clear the sticky readout so re-enabling shows "measuring…"
                        // until the first at-rest probe, not a stale value.
                        if (!e.target.checked) setLastPhantomPixels(null);
                      }}
                    />
                    phantom check
                  </label>
                </div>
              </div>
              <TileHealth
                blankNow={view.last?.snapshot.blankVisibleTiles ?? 0}
                blankPeak={view.blankPeak}
                hitRate={view.cacheHitRate}
                evictions={view.last?.snapshot.evictions ?? 0}
                stretchNow={view.blitStretch}
                stretchPeak={view.blitStretchPeak}
              />
            </section>

            {/* 2 — BUDGET split (the key new view) */}
            <section className="mb-3 border-t border-border pt-2">
              <div className="mb-1 font-semibold">frame budget (dt split)</div>
              <BudgetBar label="current" split={view.budgetCurrent} />
              <BudgetBar label="avg 30f" split={view.budgetAvg} />
              <BudgetLegend split={view.budgetCurrent} />
            </section>

            {/* 3 — per-pass (wasm) + ts-stages */}
            <section className="mb-3 border-t border-border pt-2">
              <div className="mb-1 font-semibold">wasm per-pass</div>
              <StackedBar breakdown={view.current} />
              <div className="mb-1 mt-1 text-foreground-muted">avg {AVG_FRAMES}f</div>
              <StackedBar breakdown={view.avg} />
              <PassLegend breakdown={view.avg} />

              <div className="mb-1 mt-2 font-semibold">ts-engine stages</div>
              <TsStackedBar breakdown={view.tsCurrent} />
              <div className="mb-1 mt-1 text-foreground-muted">avg {AVG_FRAMES}f</div>
              <TsStackedBar breakdown={view.tsAvg} />
              <TsLegend breakdown={view.tsAvg} />
            </section>

            {/* 4 — threads / workers / GPU / LoAF lanes */}
            <section className="mb-3 border-t border-border pt-2">
              <div className="mb-1 font-semibold">threads / lanes</div>
              <MainLane summary={view.summary} />
              {view.lanes.map((l) => (
                <WorkerLaneRow key={l.label} readout={l} />
              ))}
              <GpuLane submitMs={view.gpuSubmitMs} uploads={view.last?.snapshot.imageUploads ?? 0} />
              <LoafLane stats={view.loaf} recent={view.recentLoaf} />
            </section>

            {/* 5 — counters strip */}
            {view.last && (
              <CountersStrip
                frame={view.last}
                phantomEnabled={phantomCheck}
                phantomPixels={lastPhantomPixels}
              />
            )}

            {/* 6 — spike capture + record */}
            <section className="mt-3 border-t border-border pt-2">
              <div className="mb-1 flex items-center justify-between">
                <label className="flex items-center gap-1">
                  spike &gt;
                  <input
                    type="number"
                    aria-label="Spike threshold ms"
                    className="w-12 rounded bg-black/20 px-1"
                    value={thresholdMs}
                    step={1}
                    onChange={(e) => setThreshold(Number(e.target.value) || FRAME_BUDGET_MS)}
                  />
                  ms
                </label>
                <div className="flex items-center gap-2">
                  {recording && <span className="text-red-400">● rec {recordCount}</span>}
                  <button
                    type="button"
                    className="rounded bg-black/30 px-2 py-0.5 hover:bg-black/50"
                    onClick={recording ? stopRecording : startRecording}
                  >
                    {recording ? 'stop + export' : 'record'}
                  </button>
                </div>
              </div>
              <ul aria-label="Spike list" className="max-h-28 space-y-0.5 overflow-auto">
                {spikes.length === 0 && <li className="text-foreground-muted">no spikes</li>}
                {spikes.map((s, i) => (
                  <li key={`${s.timestampMs}-${i}`}>
                    <button
                      type="button"
                      title="Drill into this spike's paint breakdown"
                      onClick={() =>
                        setSelectedFrame({ snapshot: s.snapshot, timestampMs: s.timestampMs, deltaMs: 0 })
                      }
                      className="w-full cursor-pointer text-left text-foreground-muted hover:text-foreground"
                    >
                      ⚠ {s.frameMs.toFixed(1)}ms @ +{s.relativeSeconds.toFixed(1)}s —{' '}
                      {s.topPasses.map((p) => `${p.label} ${(p.micros / 1000).toFixed(1)}ms`).join(' · ')}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The current-frame headline. THE value to watch is `render` (renderCostMs = Σ of
 * every pass = real main-thread work) — it is the hero number and turns red over
 * budget, because spike / over-budget detection keys off exactly this. `dt` (wall-
 * clock since the last frame) and `wall` (render() wall-to-wall timer) are tiny and
 * muted: under render-on-demand the loop SLEEPS when idle, so a large `dt`/`wall` is
 * just an idle gap, NOT jank — they must never read as the headline number (that's
 * the "5-second frame" illusion). p50/p95/max are over `render` cost, not `dt`.
 */
function CurrentFramePanel({
  summary,
  p50,
  p95,
  max,
  budgetMs,
}: {
  summary: CurrentFrameSummary | null;
  p50: number;
  p95: number;
  max: number;
  budgetMs: number;
}) {
  const renderMs = summary?.renderCostMs ?? null;
  const overBudget = renderMs !== null && renderMs > budgetMs;
  const idleGap = summary !== null && summary.dtMs > 100;
  return (
    <section className="mb-3" aria-label="Current frame">
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">current frame</span>
        <span className="text-foreground-muted">
          render p50 {p50.toFixed(1)} · p95 {p95.toFixed(1)} · max {max.toFixed(1)} ms
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-4">
        {/* HERO — the real render work this frame. THE jank signal; red over budget. */}
        <span
          className={`text-2xl font-bold tabular-nums ${overBudget ? 'text-red-400' : ''}`}
          title="render() main-thread work this frame (sum of every pass) — THE value to watch; red when over the frame budget"
        >
          {renderMs !== null ? renderMs.toFixed(1) : '—'}
          <span className="ml-0.5 text-sm font-normal text-foreground-muted">ms render</span>
        </span>
        {/* Muted cadence. Large = idle gap (the loop slept) — informational, not jank. */}
        <span
          className="text-xs tabular-nums text-foreground-muted"
          title="wall-clock since the last frame. Render-on-demand sleeps when idle, so a large value is just an idle gap — NOT jank."
        >
          {summary ? summary.dtMs.toFixed(0) : '—'}
          <span className="ml-0.5">ms since{idleGap ? ' · idle' : ''}</span>
        </span>
        <span
          className="text-xs tabular-nums text-foreground-muted"
          title="render() wall-to-wall timer — counts the idle gap before a wake frame; not jank"
        >
          {summary ? summary.totalFrameMs.toFixed(0) : '—'}
          <span className="ml-0.5">ms wall</span>
        </span>
      </div>
      <div className="text-foreground-muted">
        dominant:{' '}
        <span className="text-foreground">
          {summary ? `${summary.dominant.label} ${summary.dominant.ms.toFixed(1)}ms` : '—'}
        </span>
      </div>
    </section>
  );
}

/** The frame-budget stacked bar: wasm / ts / browser-gap, normalized to `dt`. */
function BudgetBar({ label, split }: { label: string; split: FrameBudgetSplit }) {
  const total = split.dtMs > 0 ? split.dtMs : split.wasmRenderMs + split.tsEngineMs + split.browserGapMs;
  const pct = (ms: number): number => (total > 0 ? (ms / total) * 100 : 0);
  return (
    <div className="mb-1 flex items-center gap-2">
      <span className="w-14 shrink-0 text-foreground-muted">{label}</span>
      <div className="flex h-3 flex-1 overflow-hidden rounded bg-black/20">
        <div
          title={`wasm-render ${split.wasmRenderMs.toFixed(2)}ms`}
          style={{ width: `${pct(split.wasmRenderMs)}%`, backgroundColor: BUDGET_COLORS.wasm }}
        />
        <div
          title={`ts-engine ${split.tsEngineMs.toFixed(2)}ms`}
          style={{ width: `${pct(split.tsEngineMs)}%`, backgroundColor: BUDGET_COLORS.ts }}
        />
        <div
          title={`browser/gap ${split.browserGapMs.toFixed(2)}ms`}
          style={{ width: `${pct(split.browserGapMs)}%`, backgroundColor: BUDGET_COLORS.gap }}
        />
      </div>
      <span className="w-12 shrink-0 text-right tabular-nums text-foreground-muted">
        {total.toFixed(1)}
      </span>
    </div>
  );
}

/** A legend for the budget bar's three buckets with their current-frame ms. */
function BudgetLegend({ split }: { split: FrameBudgetSplit }) {
  const rows = [
    { label: 'wasm-render', color: BUDGET_COLORS.wasm, ms: split.wasmRenderMs },
    { label: 'ts-engine', color: BUDGET_COLORS.ts, ms: split.tsEngineMs },
    { label: 'browser/gap', color: BUDGET_COLORS.gap, ms: split.browserGapMs },
  ];
  return (
    <ul className="mt-1 flex gap-3 text-[10px] text-foreground-muted">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: r.color }} />
          {r.label} {r.ms.toFixed(1)}ms
        </li>
      ))}
    </ul>
  );
}

/** A horizontal stacked bar of the per-pass µs (DOM flex, fraction-widthed). */
function StackedBar({ breakdown }: { breakdown: PassBreakdown }) {
  return (
    <div className="flex h-3 w-full overflow-hidden rounded bg-black/20">
      {breakdown.segments
        .filter((s) => s.fraction > 0)
        .map((s) => (
          <div
            key={s.label}
            title={`${s.label}: ${(s.micros / 1000).toFixed(2)}ms (${(s.fraction * 100).toFixed(1)}%)`}
            style={{ width: `${s.fraction * 100}%`, backgroundColor: s.color }}
          />
        ))}
    </div>
  );
}

/** A compact legend listing the non-zero passes with their µs + %. */
function PassLegend({ breakdown }: { breakdown: PassBreakdown }) {
  const rows = breakdown.segments.filter((s) => s.micros > 0).sort((a, b) => b.micros - a.micros);
  return (
    <ul className="mt-1 grid grid-cols-2 gap-x-2 text-[10px] text-foreground-muted">
      {rows.map((s) => (
        <li key={s.label} className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
          {s.label} {(s.micros / 1000).toFixed(2)}ms ({(s.fraction * 100).toFixed(0)}%)
        </li>
      ))}
    </ul>
  );
}

/** The ts-engine per-stage stacked bar (fraction-widthed, ms). */
function TsStackedBar({ breakdown }: { breakdown: TsStageBreakdown }) {
  return (
    <div className="flex h-3 w-full overflow-hidden rounded bg-black/20">
      {breakdown.segments
        .filter((s) => s.fraction > 0)
        .map((s) => (
          <div
            key={s.label}
            title={`${s.label}: ${s.ms.toFixed(2)}ms (${(s.fraction * 100).toFixed(1)}%)`}
            style={{ width: `${s.fraction * 100}%`, backgroundColor: s.color }}
          />
        ))}
    </div>
  );
}

/** A compact legend for the ts-engine stages with their ms + %. */
function TsLegend({ breakdown }: { breakdown: TsStageBreakdown }) {
  const rows = breakdown.segments.filter((s) => s.ms > 0).sort((a, b) => b.ms - a.ms);
  return (
    <ul className="mt-1 grid grid-cols-2 gap-x-2 text-[10px] text-foreground-muted">
      {rows.length === 0 && <li>ts: idle</li>}
      {rows.map((s) => (
        <li key={s.label} className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
          {s.label} {s.ms.toFixed(2)}ms ({(s.fraction * 100).toFixed(0)}%)
        </li>
      ))}
    </ul>
  );
}

/**
 * Shared lane row: a fixed-width label column (never wraps) + a right-aligned,
 * wrapping metric area. The fixed first column makes every lane's label and
 * metrics line up vertically so the panel scans like a table instead of ragged
 * `·`-separated text. `warn` reddens/bolds the row when the lane is backed up.
 */
function LaneRow({
  label,
  warn,
  accent,
  children,
}: {
  label: string;
  warn?: boolean;
  accent?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`grid grid-cols-[4.75rem_1fr] items-baseline gap-x-2 py-px text-[10px] ${
        warn ? 'font-semibold text-red-400' : ''
      } ${accent ?? ''}`}
    >
      <span className={`whitespace-nowrap ${warn || accent ? '' : 'text-foreground-muted'}`}>
        {label}
        {warn ? ' ⚠' : ''}
      </span>
      <div className="flex flex-wrap justify-end gap-x-2.5 gap-y-px tabular-nums">{children}</div>
    </div>
  );
}

/** One metric chip: a muted caption + a value (value brightened when `strong`). */
function Metric({ name, value, strong }: { name?: string; value: string; strong?: boolean }) {
  return (
    <span className={strong ? 'text-foreground' : 'text-foreground-muted'}>
      {name ? <span className="opacity-60">{name} </span> : null}
      {value}
    </span>
  );
}

/**
 * Tile correctness signals — what the timing lanes can't show: how much of the
 * visible canvas is BLANK (no cached texture → the user sees nothing there until
 * a frame paints it, the "tiles wait for interaction" symptom) and the tile cache
 * HIT-RATE (low = eviction churn / constant re-raster). Coloured by severity so a
 * glance tells you whether the renderer is actually showing the scene.
 */
function TileHealth({
  blankNow,
  blankPeak,
  hitRate,
  evictions,
  stretchNow,
  stretchPeak,
}: {
  blankNow: number;
  blankPeak: number;
  hitRate: number;
  evictions: number;
  stretchNow: number;
  stretchPeak: number;
}) {
  const hitPct = Math.round(hitRate * 100);
  const hitColor = hitPct < 85 ? 'text-red-400' : hitPct < 95 ? 'text-amber-400' : 'text-emerald-400';
  // Blur signal: 1.0 = baked at the live scale (sharp); >1 = upscaled stale tiles.
  const stretchColor =
    stretchNow > 1.5 ? 'text-red-400' : stretchNow > 1.08 ? 'text-amber-400' : 'text-emerald-400';
  return (
    <div className="grid grid-cols-[1fr_1fr] gap-x-3 gap-y-0.5 text-[10px]">
      <LaneRow label="blank" warn={blankNow > 0}>
        <Metric value={`${blankNow}`} strong />
        <Metric name="peak" value={`${blankPeak}`} />
      </LaneRow>
      <div className={`grid grid-cols-[3.25rem_1fr] items-baseline gap-x-2 ${hitColor}`}>
        <span className="whitespace-nowrap">cache hit</span>
        <span className="flex justify-end tabular-nums">{hitPct}%</span>
      </div>
      <div className={`grid grid-cols-[3.25rem_1fr] items-baseline gap-x-2 ${stretchColor}`}>
        <span className="whitespace-nowrap">sharpness</span>
        <span className="flex justify-end tabular-nums">
          {stretchNow.toFixed(2)}× <span className="text-foreground-muted">pk {stretchPeak.toFixed(2)}×</span>
        </span>
      </div>
      <div className="col-span-2 text-foreground-muted">
        {blankNow > 0
          ? `⚠ ${blankNow} visible tile(s) painting blank THIS frame`
          : stretchNow > 1.08
            ? `⚠ tiles upscaled ${stretchNow.toFixed(2)}× — blurry (re-tile not caught up)`
            : blankPeak > 0
              ? `recently saw ${blankPeak} blank tile(s) — content waited for a frame`
              : hitPct < 95
                ? `eviction churn: ${evictions} evicted this frame, re-rastering`
                : 'sharp + all visible tiles cached ✓'}
      </div>
    </div>
  );
}

/** The Main thread lane: ts-engine + wasm render ms for the current frame. */
function MainLane({ summary }: { summary: CurrentFrameSummary | null }) {
  return (
    <LaneRow label="main">
      <Metric name="ts" value={`${summary ? summary.tsEngineMs.toFixed(2) : '0.00'}ms`} />
      <Metric name="wasm" value={`${summary ? summary.renderCostMs.toFixed(2) : '0.00'}ms`} strong />
    </LaneRow>
  );
}

/** A worker lane row: queue depth + last/max ms; highlighted when backed up. */
function WorkerLaneRow({ readout }: { readout: LaneReadout }) {
  const l = readout.lane;
  return (
    <LaneRow label={readout.label} warn={readout.backedUp}>
      <Metric name="queue" value={l.peakActive > l.active ? `${l.active} ↑${l.peakActive}` : `${l.active}`} />
      <Metric name="last" value={`${l.lastDurationMs.toFixed(0)}ms`} strong />
      <Metric name="max" value={`${l.maxDurationMs.toFixed(0)}ms`} />
      <Metric name="done" value={`${l.completed}`} />
    </LaneRow>
  );
}

/** The GPU lane: flush-submit ms as the submit proxy + image uploads. */
function GpuLane({ submitMs, uploads }: { submitMs: number; uploads: number }) {
  return (
    <LaneRow label="gpu">
      <Metric name="submit" value={`${submitMs.toFixed(2)}ms`} strong />
      <Metric name="uploads" value={`${uploads}`} />
    </LaneRow>
  );
}

/** A single recent-LoAF entry rendered as a mini bar: light track = total frame
 * time, bright fill = the blocking portion, scaled to the worst recent frame. */
function LoafBar({ totalMs, blockMs, maxMs }: { totalMs: number; blockMs: number; maxMs: number }) {
  const pct = (v: number): string => `${Math.min(100, (v / Math.max(maxMs, 1)) * 100)}%`;
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-2">
      <span className="relative h-1.5 overflow-hidden rounded-sm bg-white/10">
        <span className="absolute inset-y-0 left-0 rounded-sm bg-amber-400/30" style={{ width: pct(totalMs) }} />
        <span className="absolute inset-y-0 left-0 rounded-sm bg-amber-400/80" style={{ width: pct(blockMs) }} />
      </span>
      <span className="tabular-nums text-foreground-muted">
        {totalMs.toFixed(0)}
        <span className="opacity-50">/{blockMs.toFixed(0)}</span>ms
      </span>
    </li>
  );
}

/** The LoAF lane: count + worst + total blocking, plus the recent entries as bars. */
function LoafLane({ stats, recent }: { stats: LoafStats; recent: LoafEntry[] }) {
  const backedUp = stats.count > 0;
  const shown = recent.slice(-4).reverse();
  const maxMs = Math.max(stats.maxDurationMs, ...shown.map((e) => e.durationMs), 1);
  return (
    <div className="mt-0.5">
      <LaneRow label="loaf" accent={backedUp ? 'text-amber-400' : undefined}>
        <Metric name="count" value={`${stats.count}`} strong />
        <Metric name="worst" value={`${stats.maxDurationMs.toFixed(0)}ms`} />
        <Metric name="block" value={`${stats.totalBlockingMs.toFixed(0)}ms`} />
      </LaneRow>
      {shown.length > 0 && (
        <ul className="ml-[4.75rem] mt-0.5 max-h-16 space-y-0.5 overflow-auto pl-2 text-[10px]">
          {shown.map((e, i) => (
            <LoafBar key={i} totalMs={e.durationMs} blockMs={e.blockingDurationMs} maxMs={maxMs} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The raw counters line — tiles, save_layers, rebakes, walk, reindex, VRAM, mode. */
function CountersStrip({
  frame,
  phantomEnabled,
  phantomPixels,
}: {
  frame: ProfilerFrame;
  /** Whether the phantom-pixel probe toggle is ON (distinct from "this frame ran it"). */
  phantomEnabled: boolean;
  /** Sticky last CHECKED phantom-pixel count; `null` = enabled but not measured yet. */
  phantomPixels: number | null;
}) {
  const s = frame.snapshot;
  const mib = (b: number): string => (b / 1_048_576).toFixed(1);
  return (
    <section className="grid grid-cols-2 gap-x-3 gap-y-0.5 border-t border-border pt-2 text-[10px] text-foreground-muted">
      <span>reraster: {s.tilesRerastered}</span>
      <span>save_layers: {s.saveLayers}</span>
      <span>fx_rebake: {s.effectRebakes}</span>
      <span>inst_rebake: {s.instanceRebakes}</span>
      <span>walk: {s.paintWalkNodes}</span>
      <span>reindex: {s.reindexActive ? 'on' : 'off'}</span>
      <span>frame: {s.frameType === 0 ? 'Full' : 'Partial'}</span>
      <span>vram: {mib(s.vramResourceBytes)} MiB ({s.vramResourceCount})</span>
      <span>fx-nodes: {s.effectNodeCount}</span>
      <span>tiles: {mib(s.vramTileEst)} · img: {mib(s.vramImageEst)}</span>
      <span>var-snap: {mib(s.vramInstanceEst)} ({s.snapshotVariantCount})</span>
      <span>resid: {mib(s.vramTextAtlasResidual)}</span>
      <span>ghosts: {s.staleTilesBlitted}/{s.tilesBlitted} blit · {s.ghostsPruned} pruned</span>
      <span>scale: live {s.liveScaleMilli} / bake {s.bakeScaleMilli}</span>
      <span className={s.staleContentTiles > 0 ? 'col-span-2 font-semibold text-red-400' : 'col-span-2'}>
        {s.staleContentTiles > 0 ? '⚠ ' : ''}trail (stale content): {s.staleContentTiles}/{s.visibleCachedTiles} tiles
      </span>
      <span
        className={
          phantomEnabled && phantomPixels && phantomPixels > 0
            ? 'col-span-2 font-semibold text-red-400'
            : 'col-span-2'
        }
      >
        {!phantomEnabled
          ? 'phantom: off (enable “phantom check”)'
          : phantomPixels === null
            ? 'phantom: measuring… (idle a frame)'
            : `${phantomPixels > 0 ? '⚠ ' : ''}phantom px: ${phantomPixels.toLocaleString()} (sync tiles)`}
      </span>
    </section>
  );
}

/**
 * The paint-breakdown DRILL-DOWN: when the user clicks a sparkline bar (or a spike
 * row), this frozen-frame panel explains WHAT the paint pass drew that frame — the
 * per-KIND shapes (rect / frame / text / …) and the per-OP draws (fills, strokes,
 * glyph runs, shadows, clips, blur layers), each summed for that one frame. It ties
 * the cost (tile_paint ms + render cost + walk nodes) to its CAUSE, so a spike has
 * an explanation, not just a magnitude. The full (incl. zero) data rides in every
 * recorded NDJSON frame (`snapshot.paint`) for AI / offline analysis — this is the
 * on-click UI view. Empty (all-zero) frames say "nothing painted" (a pure pan/blit).
 */
function PaintBreakdownPanel({ frame, onClose }: { frame: ProfilerFrame; onClose: () => void }) {
  const s = frame.snapshot;
  const summary: PaintBreakdownSummary = summarizePaintBreakdown([s]);
  const renderMs = renderCostUs(s) / 1000;
  const tilePaintMs = s.tilePaintUs / 1000;
  const empty = summary.totalShapes === 0 && summary.totalOps === 0;
  return (
    <section
      aria-label="Paint breakdown"
      className="mt-2 rounded border border-border bg-black/30 p-2 text-[10px]"
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="font-semibold text-foreground">paint breakdown (selected frame)</span>
        <button
          type="button"
          aria-label="Close paint breakdown"
          className="text-foreground-muted hover:text-foreground"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className="mb-1 text-foreground-muted">
        render {renderMs.toFixed(2)}ms · tile_paint {tilePaintMs.toFixed(2)}ms · walk{' '}
        {s.paintWalkNodes} nodes · {summary.totalShapes} shapes / {summary.totalOps} ops
      </div>
      <PassSplit s={s} />
      {empty ? (
        <div className="text-foreground-muted">nothing painted this frame (pure pan / blit)</div>
      ) : (
        <div className="grid grid-cols-2 gap-x-3">
          <PaintColumn title="shapes (kind)" rows={summary.kinds} total={summary.totalShapes} />
          <PaintColumn title="draws (op)" rows={summary.ops} total={summary.totalOps} />
        </div>
      )}
    </section>
  );
}

/**
 * Per-PASS µs split of the selected frame — the "where did 100ms go when
 * tile_paint was 0.2ms" attribution (user-reported small-scene spikes). Every
 * pass the wasm frame times is listed when non-trivial, plus the residual
 * (`total − Σ passes`): a large residual means the cost sits in un-timed glue
 * and needs a new pass timer, not guesswork.
 */
function PassSplit({ s }: { s: ProfilerFrame['snapshot'] }) {
  const passes: [string, number][] = [
    ['delta_apply', s.deltaApplyUs],
    ['reindex', s.reindexUs],
    ['decode', s.decodeUs],
    ['inst_snapshot', s.instanceSnapshotUs],
    ['text_layout', s.textLayoutUs],
    ['tile_paint', s.tilePaintUs],
    ['blit_visible', s.blitVisibleUs],
    ['blit_backdrop', s.blitBackdropUs],
    ['blit_chrome', s.blitChromeUs],
    ['flush_submit', s.flushSubmitUs],
    ['phantom', s.phantomUs],
  ];
  const sum = passes.reduce((a, [, us]) => a + us, 0);
  const residual = Math.max(0, s.totalFrameUs - sum);
  const shown = passes.filter(([, us]) => us >= 100); // ≥0.1ms — hide noise
  return (
    <div className="mb-1">
      <div className="mb-0.5 font-semibold text-foreground-muted">passes (µs)</div>
      <ul className="grid grid-cols-2 gap-x-3 space-y-px">
        {shown.map(([label, us]) => (
          <li key={label} className="flex items-baseline justify-between gap-2">
            <span className="text-foreground-muted">{label}</span>
            <span className="tabular-nums text-foreground">{us}</span>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-2">
          <span className={residual > 5000 ? 'font-semibold text-red-400' : 'text-foreground-muted'}>
            unattributed
          </span>
          <span className="tabular-nums text-foreground">{residual}</span>
        </li>
      </ul>
    </div>
  );
}

/** One column of the paint drill-down: a titled list of `label … count` rows. */
function PaintColumn({
  title,
  rows,
  total,
}: {
  title: string;
  rows: { label: string; count: number }[];
  total: number;
}) {
  return (
    <div>
      <div className="mb-0.5 flex items-baseline justify-between text-foreground-muted">
        <span className="font-semibold">{title}</span>
        <span className="tabular-nums">{total}</span>
      </div>
      <ul className="space-y-px">
        {rows.length === 0 && <li className="text-foreground-muted">—</li>}
        {rows.map((r) => (
          <li key={r.label} className="flex items-baseline justify-between gap-2">
            <span className="text-foreground-muted">{r.label}</span>
            <span className="tabular-nums text-foreground">{r.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Paint the frame-time sparkline into the canvas: a bar per frame (red over the
 * budget, dim otherwise) + a budget reference line. Pure draw off the ms series.
 */
function paintSparkline(canvas: HTMLCanvasElement | null, frameMs: number[], budgetMs: number): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (frameMs.length === 0) return;
  // Scale: cap the y-axis at max(2× budget, observed max) so a single huge spike
  // doesn't flatten the rest to invisibility while normal frames stay legible.
  const observedMax = Math.max(...frameMs);
  const yMax = Math.max(budgetMs * 2, observedMax);
  const barW = w / frameMs.length;
  for (let i = 0; i < frameMs.length; i++) {
    const ms = frameMs[i]!;
    const barH = Math.min(h, (ms / yMax) * h);
    ctx.fillStyle = ms > budgetMs ? '#e74c3c' : '#5fb3b3';
    ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 0.5), barH);
  }
  // Budget reference line.
  const budgetY = h - (budgetMs / yMax) * h;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, budgetY);
  ctx.lineTo(w, budgetY);
  ctx.stroke();
}
