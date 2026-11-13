import { Tooltip } from '@repo/ui-kit/overlays';
/** Presentational content for the editor devtools Performance tab. */

import { useCallback, useSyncExternalStore } from 'react';
import { FRAME_BUDGET_MS } from './profilerReducers';
import { AVG_FRAMES, type PerformanceTabState } from './usePerformanceTab';
import { CurrentFramePanel } from './components/CurrentFramePanel';
import { BudgetBar, BudgetLegend } from './components/BudgetBar';
import {
  StackedBar,
  PassLegend,
  TsStackedBar,
  TsLegend,
} from './components/PassBreakdown';
import {
  MainLane,
  WorkerLaneRow,
  GpuLane,
  GpuTimingLane,
  LoafLane,
} from './components/Lanes';
import { TileHealth } from './components/TileHealth';
import { GeometryFixpoint } from './components/GeometryFixpoint';
import { NamedStageRows } from './components/NamedStageRows';
import { InputLatencyPanel } from './components/InputLatencyPanel';
import { InteractionCostPanel } from './components/InteractionCostPanel';
import { WakeAttributionPanel } from './components/WakeAttributionPanel';
import { NativePresentPanel } from './components/NativePresentPanel';
import { NativeQueuePanel } from './components/NativeQueuePanel';
import { CountersStrip } from './components/CountersStrip';
import { PaintBreakdownPanel } from './components/PaintBreakdownPanel';
import { TestProgramPanel } from './components/TestProgramPanel';
import { ModernBenchLauncher } from '@/features/editor/bench/ModernBenchLauncher';

/** Sparkline canvas dims (CSS px). */
const SPARK_W = 320;
const SPARK_H = 44;

import type { WorkspaceCatalogService } from '@/composition';

interface PerformanceTabProps {
  workspaceCatalogService?: WorkspaceCatalogService;
  state: PerformanceTabState;
}

export function PerformanceTab({
  state,
  workspaceCatalogService,
}: PerformanceTabProps) {
  const {
    backend,
    view,
    spikes,
    profileRecorder,
    recordCount,
    debugTiles,
    phantomCheck,
    lastPhantomPixels,
    thresholdMs,
    latencyThresholdMs,
    latencyTrigger,
    setLatencyThreshold,
    selectedFrame,
    sparkRef,
    presentSparkRef,
    setThreshold,
    onSparkClick,
    startRecording,
    stopRecording,
    exportCanvasFrames,
    setSelectedFrame,
    toggleDebugTiles,
    togglePhantomCheck,
  } = state;

  // PerformanceTab is mounted only while its panel is visible. Keeping the
  // external-store subscription here lets the global controller continue to
  // record with zero React rerenders from high-frequency snapshot publication
  // while the profiler is closed or the Logs tab is selected.
  const subscribeProfileRecorder = useCallback(
    (listener: () => void) => profileRecorder.subscribe(listener),
    [profileRecorder],
  );
  const getProfileRecorderSnapshot = useCallback(
    () => profileRecorder.getSnapshot(),
    [profileRecorder],
  );
  const profileRecording = useSyncExternalStore(
    subscribeProfileRecorder,
    getProfileRecorderSnapshot,
    getProfileRecorderSnapshot,
  );

  const isRenderCore = backend === 'render-core';
  const shouldStopRecording =
    profileRecording.status === 'recording' ||
    (profileRecording.status === 'failed' && profileRecording.path !== null);
  const recordingActionDisabled =
    !profileRecording.available ||
    profileRecording.status === 'starting' ||
    profileRecording.status === 'stopping';
  const recordingActionLabel =
    profileRecording.status === 'starting'
      ? 'starting…'
      : profileRecording.status === 'stopping'
        ? 'stopping…'
        : profileRecording.status === 'recording'
          ? 'stop'
          : shouldStopRecording
            ? 'retry stop'
            : 'record';
  const recordingPath =
    profileRecording.path ?? profileRecording.lastCompletedPath;

  return (
    <div className='max-h-[80vh] overflow-y-auto overscroll-contain p-3'>
      <ModernBenchLauncher service={workspaceCatalogService} />
      <TestProgramPanel />
      <section aria-label='Continuous profile recording' className='mb-3'>
        <div className='flex items-center justify-between gap-2'>
          <div>
            <span className='font-semibold'>continuous profile</span>{' '}
            <span
              className={
                profileRecording.status === 'recording'
                  ? 'text-red-400'
                  : 'text-foreground-muted'
              }
            >
              {profileRecording.status === 'recording' ? '● ' : ''}
              {profileRecording.status}
            </span>
          </div>
          <button
            type='button'
            className='rounded bg-black/30 px-2 py-0.5 hover:bg-black/50 disabled:cursor-not-allowed disabled:opacity-50'
            disabled={recordingActionDisabled}
            onClick={shouldStopRecording ? stopRecording : startRecording}
          >
            {recordingActionLabel}
          </button>
        </div>
        {!profileRecording.available ? (
          <p className='mt-1 text-amber-400'>
            continuous recording unavailable in this host
          </p>
        ) : null}
        {recordingPath ? (
          <p className='mt-1 break-all text-foreground-muted'>
            file: {recordingPath}
          </p>
        ) : null}
        <p className='mt-1 text-foreground-muted'>
          React commits: {profileRecording.reactCommitCount} · canvas frames:{' '}
          {profileRecording.renderFrameCount} · queued:{' '}
          {profileRecording.queuedRecordCount} · dropped:{' '}
          {profileRecording.droppedCount}
        </p>
        {profileRecording.persistenceDegraded ? (
          <p className='mt-1 text-amber-400'>
            persistence degraded — retrying the last unacknowledged batch
          </p>
        ) : null}
        {profileRecording.error ? (
          <p role='alert' className='mt-1 text-red-400'>
            {profileRecording.error}
          </p>
        ) : null}
      </section>

      {!isRenderCore ? (
        <p className='text-foreground-muted'>
          canvas inactive ({backend}) — React commits are still recorded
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
            ticks={view.ticks}
            renderedTicks={view.renderedTicks}
          />

          <NativeQueuePanel readout={view.nativeQueue} budgetMs={thresholdMs} />

          {view.presentedFrameMs.length > 0 ? (
            <section className='mb-3' aria-label='Visible frame cadence'>
              <div className='mb-1 flex items-baseline justify-between gap-2'>
                <span className='font-semibold'>visible frames</span>
                <span className='text-foreground-muted'>
                  present p50 {view.presentedP50.toFixed(1)} · p95{' '}
                  {view.presentedP95.toFixed(1)} · max{' '}
                  {view.presentedMax.toFixed(1)} ms
                </span>
              </div>
              <Tooltip description='Time between frames actually presented by the native canvas'>
                <canvas
                  ref={presentSparkRef}
                  width={SPARK_W}
                  height={SPARK_H}
                  style={{ width: '100%', height: SPARK_H }}
                  className='rounded bg-black/20'
                />
              </Tooltip>
              <div className='mt-0.5 text-foreground-muted'>
                over budget ({thresholdMs.toFixed(1)}ms):{' '}
                {view.presentedOverBudget}/{view.presentedFrameMs.length}
              </div>
            </section>
          ) : null}

          {/* 1b — renderer-cost sparkline (click a bar → paint-breakdown drill-down) */}
          <section className='mb-3'>
            <div className='mb-1 font-semibold'>renderer cost</div>
            <Tooltip description="Click a bar to drill into that frame's paint breakdown">
              <canvas
                ref={sparkRef}
                width={SPARK_W}
                height={SPARK_H}
                style={{ width: '100%', height: SPARK_H }}
                onClick={onSparkClick}
                className='cursor-pointer rounded bg-black/20'
              />
            </Tooltip>
            <div className='mt-0.5 flex items-center justify-between text-foreground-muted'>
              <span>
                render over budget ({thresholdMs.toFixed(1)}ms):{' '}
                {view.overBudget}/{view.frameMs.length}
              </span>
              <span className='text-caption opacity-60'>
                click a bar → breakdown
              </span>
            </div>
            {selectedFrame && (
              <PaintBreakdownPanel
                frame={selectedFrame}
                onClose={() => setSelectedFrame(null)}
              />
            )}
          </section>

          {/* 1c — TILE HEALTH (correctness, not timing): blank-on-screen + cache hit-rate */}
          <section className='mb-3 border-t border-border pt-2'>
            <div className='mb-1 flex items-center justify-between'>
              <span className='font-semibold'>tiles (correctness)</span>
              <div className='flex items-center gap-2'>
                <label className='flex items-center gap-1 text-caption text-foreground-muted'>
                  <input
                    type='checkbox'
                    checked={debugTiles}
                    onChange={(e) => toggleDebugTiles(e.target.checked)}
                  />
                  tile outlines
                </label>
                {/* General phantom-pixel probe: cached tile ≠ clean re-bake =
                      trail/ghost. Opt-in (costly per-tile re-bake + read-back). */}
                <label className='flex items-center gap-1 text-caption text-foreground-muted'>
                  <input
                    type='checkbox'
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

          {/* 1d — GEOMETRY FIXPOINT: what the systems pass wrote, not how long it took */}
          <section className='mb-3 border-t border-border pt-2'>
            <div className='mb-1 font-semibold'>geometry (fixpoint)</div>
            <GeometryFixpoint readout={view.geometry} />
            <div className='mb-1 mt-2 text-foreground-muted'>
              stages, avg {AVG_FRAMES}f
            </div>
            <NamedStageRows
              rows={view.geometryStages}
              empty='the fixpoint did not run in this window'
            />
          </section>

          {/* 1d2 — INPUT → PAINT: the metric that is the feeling */}
          <section className='mb-3 border-t border-border pt-2'>
            <div className='mb-1 flex items-center justify-between'>
              <span className='font-semibold'>
                input → paint (pixel-confirmed)
              </span>
              <label className='flex items-center gap-1 text-caption text-foreground-muted'>
                capture &gt;
                <input
                  type='number'
                  aria-label='Latency capture threshold ms'
                  className='w-12 rounded bg-black/20 px-1'
                  value={latencyThresholdMs}
                  step={10}
                  onChange={(e) =>
                    setLatencyThreshold(Number(e.target.value) || 100)
                  }
                />
                ms
              </label>
            </div>
            <InputLatencyPanel readout={view.latency} />
            {/* Latency says a gesture felt slow; this says what it did. */}
            <div className='mb-1 mt-2 text-foreground-muted'>
              per pointer event
            </div>
            <InteractionCostPanel rows={view.interactions} />
            {latencyTrigger && (
              <div className='mt-1 text-caption text-red-400'>
                ● recording armed by a {latencyTrigger.latencyMs.toFixed(0)}ms
                input→paint
              </div>
            )}
          </section>

          {/* 1e — WHY these frames ran */}
          <section className='mb-3 border-t border-border pt-2'>
            <div className='mb-1 font-semibold'>wake attribution</div>
            <WakeAttributionPanel
              rows={view.wakeRows}
              totals={view.wakeTotals}
              frames={view.ticks}
            />
          </section>

          {/* 1f — the canvas's OWN frame, where the host has a render thread */}
          {view.last?.snapshot.nativePresent && (
            <section className='mb-3 border-t border-border pt-2'>
              <div className='mb-1 font-semibold'>
                canvas frame (render thread)
              </div>
              <NativePresentPanel present={view.last.snapshot.nativePresent} />
            </section>
          )}

          {/* 2 — BUDGET split (the key new view) */}
          <section className='mb-3 border-t border-border pt-2'>
            <div className='mb-1 font-semibold'>frame budget (dt split)</div>
            <BudgetBar label='current' split={view.budgetCurrent} />
            <BudgetBar label='avg 30f' split={view.budgetAvg} />
            <BudgetLegend split={view.budgetCurrent} />
          </section>

          {/* 3 — per-pass (wasm) + ts-stages */}
          <section className='mb-3 border-t border-border pt-2'>
            <div className='mb-1 font-semibold'>wasm per-pass</div>
            <StackedBar breakdown={view.current} />
            <div className='mb-1 mt-1 text-foreground-muted'>
              avg {AVG_FRAMES}f
            </div>
            <StackedBar breakdown={view.avg} />
            <PassLegend breakdown={view.avg} />

            {/* What no pass claimed. Rust stamps it as total − Σ(passes), so a
                large share is the profiler saying its own pass list is
                incomplete rather than absorbing the gap. */}
            {view.attribution && (
              <div
                className={`mt-1 text-caption ${
                  view.attribution.fraction > 0.25
                    ? 'text-amber-400'
                    : 'text-foreground-muted'
                }`}
              >
                unattributed{' '}
                {(view.attribution.unattributedUs / 1000).toFixed(2)}ms of{' '}
                {(view.attribution.totalUs / 1000).toFixed(2)}ms (
                {Math.round(view.attribution.fraction * 100)}%)
                {view.attribution.fraction > 0.25
                  ? ' — the pass list does not explain this frame'
                  : ''}
              </div>
            )}

            <div className='mb-1 mt-2 font-semibold'>ts-engine stages</div>
            <TsStackedBar breakdown={view.tsCurrent} />
            <div className='mb-1 mt-1 text-foreground-muted'>
              avg {AVG_FRAMES}f
            </div>
            <TsStackedBar breakdown={view.tsAvg} />
            <TsLegend breakdown={view.tsAvg} />

            {/* The `systems` segment, split by system. Without this the bar can
                only report that the systems pass is slow. */}
            <div className='mb-1 mt-2 text-foreground-muted'>
              systems, avg {AVG_FRAMES}f
            </div>
            <NamedStageRows
              rows={view.systems}
              empty='no system ran in this window'
            />
          </section>

          {/* 4 — threads / workers / GPU / LoAF lanes */}
          <section className='mb-3 border-t border-border pt-2'>
            <div className='mb-1 font-semibold'>threads / lanes</div>
            <MainLane summary={view.summary} />
            {view.lanes.map((l) => (
              <WorkerLaneRow key={l.label} readout={l} />
            ))}
            <GpuLane
              submitMs={view.gpuSubmitMs}
              uploads={view.last?.snapshot.imageUploads ?? 0}
            />
            <GpuTimingLane readout={view.gpu} />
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

          {/* 6 — spike capture + backward-compatible flat canvas export */}
          <section className='mt-3 border-t border-border pt-2'>
            <div className='mb-1 flex items-center justify-between'>
              <label className='flex items-center gap-1'>
                spike &gt;
                <input
                  type='number'
                  aria-label='Spike threshold ms'
                  className='w-12 rounded bg-black/20 px-1'
                  value={thresholdMs}
                  step={1}
                  onChange={(e) =>
                    setThreshold(Number(e.target.value) || FRAME_BUDGET_MS)
                  }
                />
                ms
              </label>
              <div className='flex items-center gap-2'>
                <button
                  type='button'
                  className='rounded bg-black/30 px-2 py-0.5 hover:bg-black/50 disabled:cursor-not-allowed disabled:opacity-50'
                  disabled={recordCount === 0}
                  onClick={exportCanvasFrames}
                >
                  export canvas frames ({recordCount})
                </button>
              </div>
            </div>
            <ul
              aria-label='Spike list'
              className='max-h-28 space-y-0.5 overflow-auto'
            >
              {spikes.length === 0 && (
                <li className='text-foreground-muted'>no spikes</li>
              )}
              {spikes.map((s, i) => (
                <li key={`${s.timestampMs}-${i}`}>
                  <Tooltip description="Drill into this spike's paint breakdown">
                    <button
                      type='button'
                      onClick={() =>
                        setSelectedFrame({
                          snapshot: s.snapshot,
                          timestampMs: s.timestampMs,
                          deltaMs: 0,
                        })
                      }
                      className='w-full cursor-pointer text-left text-foreground-muted hover:text-foreground'
                    >
                      ⚠ {s.frameMs.toFixed(1)}ms @ +
                      {s.relativeSeconds.toFixed(1)}s —{' '}
                      {s.topPasses
                        .map(
                          (p) => `${p.label} ${(p.micros / 1000).toFixed(1)}ms`,
                        )
                        .join(' · ')}
                    </button>
                  </Tooltip>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
