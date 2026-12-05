import { renderSignedInWithRouter as render } from '@test/_helpers/renderSignedInWithRouter';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { screen, act, cleanup, fireEvent } from '@testing-library/react';
import type { FrameMetricsSnapshot } from '@repo/renderer';
import { PAINT_BREAKDOWN_ZERO } from '@repo/renderer';
import { useMountEffect } from '@repo/shared/react';
import { PerformanceTab } from '@/features/editor/devtools/tabs/performance/PerformanceTab';
import { usePerformanceTab } from '@/features/editor/devtools/tabs/performance/usePerformanceTab';
import {
  publishFrameMetrics,
  setProfilerBackend,
} from '@/features/editor/devtools/tabs/performance/frameMetricsBus';
import type { ProfilerFrame } from '@/features/editor/devtools/tabs/performance/profilerReducers';

function snap(over: Partial<FrameMetricsSnapshot> = {}): FrameMetricsSnapshot {
  const zero = {
    frameType: 0,
    tilesPainted: 0,
    tilesPendingRemaining: 0,
    cacheHits: 0,
    cacheMisses: 0,
    tilesRerastered: 0,
    evictions: 0,
    saveLayers: 0,
    effectRebakes: 0,
    instanceRebakes: 0,
    paintWalkNodes: 0,
    reindexActive: 0,
    imageDecodes: 0,
    deltaApplyUs: 0,
    vramResourceCount: 0,
    vramResourceBytes: 0,
    vramPurgeableBytes: 0,
    vramTileEst: 0,
    vramInstanceEst: 0,
    vramImageEst: 0,
    vramTextAtlasResidual: 0,
    reindexUs: 0,
    decodeUs: 0,
    instanceSnapshotUs: 0,
    textLayoutUs: 0,
    tilePaintUs: 0,
    blitVisibleUs: 0,
    blitChromeUs: 0,
    flushSubmitUs: 0,
    totalFrameUs: 0,
    imageUploads: 0,
    blankVisibleTiles: 0,
    blitStretchMilli: 0,
    snapshotVariantCount: 0,
    effectNodeCount: 0,
    tilesBlitted: 0,
    staleTilesBlitted: 0,
    ghostsPruned: 0,
    bakeScaleMilli: 0,
    liveScaleMilli: 0,
    staleContentTiles: 0,
    visibleCachedTiles: 0,
    phantomPixels: 0,
    phantomChecked: 0,
    phantomUs: 0,
    textNodesScanned: 0,
    textNodesLaidOut: 0,
    retainedTiles: 0,
    overrideTextUs: 0,
    assetUpgradeUs: 0,
    evictionUs: 0,
    housekeepingUs: 0,
    stalenessUs: 0,
    unattributedFrameUs: 0,
    programLiveVisible: 0,
    programCompiles: 0,
    programEffectBakes: 0,
    programEffectDensityReductions: 0,
    programPointerLiveVisible: 0,
    paint: { ...PAINT_BREAKDOWN_ZERO },
  } satisfies FrameMetricsSnapshot;
  return { ...zero, ...over };
}

function emit(over: Partial<FrameMetricsSnapshot>, timestampMs = 0): void {
  const frame: ProfilerFrame = {
    snapshot: snap(over),
    timestampMs,
    deltaMs: 16,
  };
  act(() => publishFrameMetrics(frame));
}


/** Advance the 10Hz refresh tick (REFRESH_MS = 100) wrapped in act. */
function flushTick(): void {
  act(() => vi.advanceTimersByTime(120));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  setProfilerBackend('render-core');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setProfilerBackend('loading');
});

const ALWAYS_VISIBLE = () => true;

function PerformanceTabHarness({
  isVisible = ALWAYS_VISIBLE,
}: {
  isVisible?: () => boolean;
}) {
  const state = usePerformanceTab(isVisible);
  // The harness stands for open devtools; the owner reports that state.
  useMountEffect(() => state.watchFrames(true));
  return <PerformanceTab state={state} />;
}

describe('PerformanceTab', () => {
  it('keeps sampling while hidden but skips the 100ms view and sparkline tick until visible', () => {
    let visible = false;
    const isVisible = () => visible;
    render(<PerformanceTabHarness isVisible={isVisible} />);

    emit({ totalFrameUs: 8_000, tilePaintUs: 6_000 }, 10);
    flushTick();

    expect(screen.getByLabelText('Current frame').textContent).toMatch(
      /dominant:\s*—/,
    );
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();

    visible = true;
    flushTick();

    expect(screen.getByLabelText('Current frame').textContent).toMatch(
      /tile_paint/,
    );
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledTimes(1);

    visible = false;
    emit({ totalFrameUs: 12_000, blitVisibleUs: 9_000 }, 20);
    flushTick();

    expect(screen.getByLabelText('Current frame').textContent).toMatch(
      /tile_paint/,
    );
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledTimes(1);

    visible = true;
    flushTick();

    expect(screen.getByLabelText('Current frame').textContent).toMatch(
      /blit_visible/,
    );
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledTimes(2);
  });

  it('drills into a clicked spike’s paint breakdown (per-kind + per-op)', () => {
    render(<PerformanceTabHarness />);

    // An over-budget frame carrying a paint breakdown: 3 rects + 1 frame painted,
    // issuing 3 solid fills + 1 clip (the frame's clip).
    emit(
      {
        totalFrameUs: 98_400,
        tilePaintUs: 70_000,
        blitVisibleUs: 12_000,
        paintWalkNodes: 4,
        paint: {
          ...PAINT_BREAKDOWN_ZERO,
          rect: 3,
          frame: 1,
          solidFills: 3,
          clips: 1,
        },
      },
      5000,
    );
    flushTick();

    // No drill-down panel until the user clicks a spike.
    expect(screen.queryByLabelText('Paint breakdown')).toBeNull();

    act(() => {
      fireEvent.click(
        screen.getByRole('button', { name: /tile_paint 70\.0ms/ }),
      );
    });

    // The drill-down panel now explains WHAT painted: 4 shapes (rect 3 + frame 1),
    // 4 ops (solid_fills 3 + clips 1).
    const panel = screen.getByLabelText('Paint breakdown');
    expect(panel.textContent).toMatch(/4 shapes \/ 4 ops/);
    expect(panel.textContent).toMatch(/rect/);
    expect(panel.textContent).toMatch(/solid_fills/);
    expect(panel.textContent).toMatch(/clips/);

    // Closing it hides the panel again.
    act(() => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Close paint breakdown' }),
      );
    });
    expect(screen.queryByLabelText('Paint breakdown')).toBeNull();
  });
});
