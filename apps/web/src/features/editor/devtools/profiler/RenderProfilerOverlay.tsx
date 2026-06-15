/**
 * DEV-only live render-core perf overlay. Mounted at the editor canvas root behind
 * an `import.meta.env.DEV` gate (stripped from prod). Toggled with Cmd/Ctrl+Shift+P.
 *
 * It subscribes to the frame-metrics bus (fed by the engine sink) and shows, live:
 *   1. a rolling frame-time sparkline (totalFrameUs/1000 ms) with a 16.7ms line +
 *      red over-budget bars, and the windowed p50/p95/max;
 *   2. a per-pass stacked breakdown (the 11 passes) — current frame + rolling avg —
 *      so the dominant pass (usually tile_paint) reads at a glance;
 *   3. a counters strip (tiles re-rastered, save_layers, rebakes, paint-walk nodes,
 *      reindex, fast-mode, VRAM);
 *   4. a pinned spike list — frames over the threshold frozen with their cause.
 *
 * Plus a record toggle: buffer every frame, export NDJSON on stop (bounded so a
 * long record can't OOM).
 *
 * To stay cheap, it SAMPLES every frame into refs but only re-renders the DOM at
 * ~10Hz (a `setInterval`), and paints the sparkline into a tiny `<canvas>` rather
 * than per-bar DOM. Under the PixiJS kill-switch (no render-core metrics) it shows
 * a "render-core not active" notice + the rAF frame-time it can still derive.
 */

import { useRef, useState, useCallback } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  FRAME_BUDGET_MS,
  computeFrameTimeStats,
  computePassBreakdown,
  captureSpike,
  pushBounded,
  serializeNdjson,
  type ProfilerFrame,
  type SpikeCapture,
} from './profilerReducers';
import {
  subscribeFrameMetrics,
  subscribeProfilerBackend,
  getProfilerBackend,
  type ProfilerBackend,
} from './frameMetricsBus';

/** Rolling sparkline window (frames) — ~2.5s at 60fps. */
const WINDOW_FRAMES = 150;
/** Rolling average window for the per-pass breakdown (frames). */
const AVG_FRAMES = 30;
/** DOM-refresh cadence (ms) — sample every frame, repaint at ~10Hz. */
const REFRESH_MS = 100;
/** Max recorded frames before the oldest are dropped (OOM guard). */
const RECORD_CAP = 10_000;
/** Max pinned spikes kept. */
const SPIKE_CAP = 20;
/** Sparkline canvas dims (CSS px). */
const SPARK_W = 320;
const SPARK_H = 48;

/** A snapshot of the derived views the DOM renders, computed at the refresh tick. */
interface OverlayView {
  frameMs: number[];
  p50: number;
  p95: number;
  max: number;
  overBudget: number;
  /** Current-frame per-pass breakdown. */
  current: ReturnType<typeof computePassBreakdown>;
  /** Rolling-average per-pass breakdown. */
  avg: ReturnType<typeof computePassBreakdown>;
  /** Latest frame's snapshot for the counters strip (null before the first). */
  last: ProfilerFrame | null;
}

const EMPTY_VIEW: OverlayView = {
  frameMs: [],
  p50: 0,
  p95: 0,
  max: 0,
  overBudget: 0,
  current: { segments: [], totalMicros: 0 },
  avg: { segments: [], totalMicros: 0 },
  last: null,
};

export function RenderProfilerOverlay() {
  const [open, setOpen] = useState(false);
  const [backend, setBackend] = useState<ProfilerBackend>(getProfilerBackend());
  const [view, setView] = useState<OverlayView>(EMPTY_VIEW);
  const [spikes, setSpikes] = useState<SpikeCapture[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordCount, setRecordCount] = useState(0);
  const [thresholdMs, setThresholdMs] = useState(FRAME_BUDGET_MS);

  // Live state held in refs — written every frame, read at the 10Hz tick.
  const windowRef = useRef<ProfilerFrame[]>([]);
  const recordRef = useRef<ProfilerFrame[]>([]);
  const recordDroppedRef = useRef(0);
  const recordingRef = useRef(false);
  const thresholdRef = useRef(thresholdMs);
  const originRef = useRef<number | null>(null);
  const sparkRef = useRef<HTMLCanvasElement | null>(null);
  const openRef = useRef(open);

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

  // Subscribe to the metrics bus + backend, accumulate into refs. Runs once;
  // the heavy DOM work happens on the throttled tick below, not here.
  useMountEffect(() => {
    const offBackend = subscribeProfilerBackend(setBackend);
    const offFrames = subscribeFrameMetrics((frame) => {
      if (originRef.current === null) originRef.current = frame.timestampMs;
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

  // 10Hz DOM refresh: recompute the derived views from the window ref + paint the
  // sparkline. Only runs while open (no work when the overlay is hidden).
  useMountEffect(() => {
    const tick = (): void => {
      // No DOM work while the overlay is hidden — sampling into refs continues so
      // the window is warm the moment it's reopened, but we don't re-render.
      if (!openRef.current) return;
      const frames = windowRef.current;
      const ft = computeFrameTimeStats(frames, thresholdRef.current);
      const avgFrames = frames.slice(-AVG_FRAMES);
      setView({
        frameMs: ft.frameMs,
        p50: ft.stats.p50,
        p95: ft.stats.p95,
        max: ft.stats.max,
        overBudget: ft.overBudgetCount,
        current: computePassBreakdown(frames.length ? [frames[frames.length - 1]!.snapshot] : []),
        avg: computePassBreakdown(avgFrames.map((f) => f.snapshot)),
        last: frames.length ? frames[frames.length - 1]! : null,
      });
      if (recordingRef.current) setRecordCount(recordRef.current.length);
      paintSparkline(sparkRef.current, ft.frameMs, thresholdRef.current);
    };
    const id = window.setInterval(tick, REFRESH_MS);
    return () => window.clearInterval(id);
  });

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

  return (
    <div
      role="dialog"
      aria-label="Render profiler"
      className="absolute right-2 top-2 z-50 w-[360px] rounded-md border border-border bg-background/95 p-3 font-mono text-xs text-foreground shadow-lg backdrop-blur"
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="font-semibold">render profiler</span>
        <button
          type="button"
          aria-label="Close profiler"
          className="text-foreground-muted hover:text-foreground"
          onClick={() => {
            openRef.current = false;
            setOpen(false);
          }}
        >
          ✕
        </button>
      </div>

      {!isRenderCore ? (
        <p className="text-foreground-muted">
          render-core not active ({backend}). Per-pass metrics are only available
          under the render-core backend.
        </p>
      ) : (
        <>
          {/* 1 — frame-time sparkline + windowed stats */}
          <section className="mb-3">
            <div className="mb-1 flex justify-between">
              <span>frame time</span>
              <span>
                p50 {view.p50.toFixed(1)} · p95 {view.p95.toFixed(1)} · max {view.max.toFixed(1)} ms
              </span>
            </div>
            <canvas
              ref={sparkRef}
              width={SPARK_W}
              height={SPARK_H}
              style={{ width: SPARK_W, height: SPARK_H }}
              className="w-full rounded bg-black/20"
            />
            <div className="mt-0.5 text-foreground-muted">
              over budget ({thresholdMs.toFixed(1)}ms): {view.overBudget}/{view.frameMs.length}
            </div>
          </section>

          {/* 2 — per-pass breakdown (current + rolling avg) */}
          <section className="mb-3">
            <div className="mb-1">per-pass (current frame)</div>
            <StackedBar breakdown={view.current} />
            <div className="mb-1 mt-2">per-pass (avg {AVG_FRAMES}f)</div>
            <StackedBar breakdown={view.avg} />
            <PassLegend breakdown={view.avg} />
          </section>

          {/* 3 — counters strip */}
          {view.last && <CountersStrip frame={view.last} />}

          {/* 4 — spike capture + record */}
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
            <ul className="max-h-32 space-y-0.5 overflow-auto">
              {spikes.length === 0 && <li className="text-foreground-muted">no spikes</li>}
              {spikes.map((s, i) => (
                <li key={`${s.timestampMs}-${i}`} className="text-foreground-muted">
                  ⚠ {s.frameMs.toFixed(1)}ms @ +{s.relativeSeconds.toFixed(1)}s —{' '}
                  {s.topPasses.map((p) => `${p.label} ${(p.micros / 1000).toFixed(1)}ms`).join(' · ')}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

/** A horizontal stacked bar of the per-pass µs (DOM flex, fraction-widthed). */
function StackedBar({ breakdown }: { breakdown: ReturnType<typeof computePassBreakdown> }) {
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
function PassLegend({ breakdown }: { breakdown: ReturnType<typeof computePassBreakdown> }) {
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

/** The raw counters line — tiles, save_layers, rebakes, walk, reindex, VRAM, mode. */
function CountersStrip({ frame }: { frame: ProfilerFrame }) {
  const s = frame.snapshot;
  const mib = (b: number): string => (b / 1_048_576).toFixed(1);
  return (
    <section className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px] text-foreground-muted">
      <span>reraster: {s.tilesRerastered}</span>
      <span>save_layers: {s.saveLayers}</span>
      <span>fx_rebake: {s.effectRebakes}</span>
      <span>inst_rebake: {s.instanceRebakes}</span>
      <span>walk: {s.paintWalkNodes}</span>
      <span>reindex: {s.reindexActive ? 'on' : 'off'}</span>
      <span>frame: {s.frameType === 0 ? 'Full' : 'Partial'}</span>
      <span>vram: {mib(s.vramResourceBytes)} MiB ({s.vramResourceCount})</span>
    </section>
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
