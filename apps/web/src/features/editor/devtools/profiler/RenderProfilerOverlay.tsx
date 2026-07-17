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
 * This file is the thin CONTAINER: it calls `useRenderProfiler()` (the data layer)
 * and `usePanelPosition()` (position + drag), then composes the presentational
 * section components in `./components/`. All live sampling / reduction and the
 * position math live in the two hooks; the sparkline paint is `./paintSparkline`.
 * Under the PixiJS kill-switch (no render-core metrics) it shows a
 * "render-core not active" notice.
 */

import { type CSSProperties } from 'react';
import { FRAME_BUDGET_MS } from './profilerReducers';
import { useRenderProfiler, AVG_FRAMES } from './useRenderProfiler';
import { usePanelPosition, PANEL_W } from './usePanelPosition';
import { CurrentFramePanel } from './components/CurrentFramePanel';
import { BudgetBar, BudgetLegend } from './components/BudgetBar';
import { StackedBar, PassLegend, TsStackedBar, TsLegend } from './components/PassBreakdown';
import { MainLane, WorkerLaneRow, GpuLane, LoafLane } from './components/Lanes';
import { TileHealth } from './components/TileHealth';
import { CountersStrip } from './components/CountersStrip';
import { PaintBreakdownPanel } from './components/PaintBreakdownPanel';

/** Sparkline canvas dims (CSS px). */
const SPARK_W = 320;
const SPARK_H = 44;

export function RenderProfilerOverlay() {
  const {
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
  } = useRenderProfiler();
  const { pos, onHeaderPointerDown, onHeaderPointerMove, onHeaderPointerUp } = usePanelPosition();

  if (!open) return null;

  const isRenderCore = backend === 'render-core';
  const panelStyle: CSSProperties = pos
    ? { left: pos.x, top: pos.y, width: PANEL_W }
    : { right: 8, top: 8, width: PANEL_W };

  return (
    <div
      role="dialog"
      aria-label="Render profiler"
      style={panelStyle}
      className="absolute z-50 rounded-md border border-border bg-bg/95 font-mono text-section-label text-foreground shadow-lg backdrop-blur"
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
          onClick={close}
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
                <span className="text-caption opacity-60">click a bar → breakdown</span>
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
                  <label className="flex items-center gap-1 text-caption text-foreground-muted">
                    <input
                      type="checkbox"
                      checked={debugTiles}
                      onChange={(e) => toggleDebugTiles(e.target.checked)}
                    />
                    tile outlines
                  </label>
                  {/* General phantom-pixel probe: cached tile ≠ clean re-bake =
                      trail/ghost. Opt-in (costly per-tile re-bake + read-back). */}
                  <label className="flex items-center gap-1 text-caption text-foreground-muted">
                    <input
                      type="checkbox"
                      checked={phantomCheck}
                      onChange={(e) => togglePhantomCheck(e.target.checked)}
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
