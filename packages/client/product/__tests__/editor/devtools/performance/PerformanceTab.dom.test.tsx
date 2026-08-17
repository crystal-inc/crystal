import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import type { FrameMetricsSnapshot } from '@repo/renderer';
import { PAINT_BREAKDOWN_ZERO } from '@repo/renderer';
import { PerformanceTab } from '@/features/editor/devtools/tabs/performance/PerformanceTab';
import { usePerformanceTab } from '@/features/editor/devtools/tabs/performance/usePerformanceTab';
import { publishFrameMetrics, setProfilerBackend } from '@/features/editor/devtools/tabs/performance/frameMetricsBus';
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

/** Emit a frame carrying a `tsEngine` timing + an explicit `dt`. */
function emitTs(
  over: Partial<FrameMetricsSnapshot>,
  tsEngine: {
    serializeMs?: number;
    viewportMs?: number;
    chromeMs?: number;
    presenceMs?: number;
    backgroundMs?: number;
  },
  deltaMs = 16,
  timestampMs = 0,
): void {
  const serializeMs = tsEngine.serializeMs ?? 0;
  const viewportMs = tsEngine.viewportMs ?? 0;
  const chromeMs = tsEngine.chromeMs ?? 0;
  const presenceMs = tsEngine.presenceMs ?? 0;
  const backgroundMs = tsEngine.backgroundMs ?? 0;
  const frame: ProfilerFrame = {
    snapshot: snap(over),
    timestampMs,
    deltaMs,
    tsEngine: {
      graphBindMs: 0,
      pollMs: 0,
      flushMs: 0,
      systemsMs: 0,
      systems: [],
      geometryStages: [],
      serializeMs,
      viewportMs,
      chromeMs,
      presenceMs,
      backgroundMs,
      totalMs: serializeMs + viewportMs + chromeMs + presenceMs + backgroundMs,
    },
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

  it('renders fed per-pass + counter metrics under the render-core backend', () => {
    render(<PerformanceTabHarness />);

    // Feed a frame dominated by tile_paint, then advance the refresh tick.
    emit(
      {
        totalFrameUs: 20_000,
        tilePaintUs: 18_000,
        blitVisibleUs: 2_000,
        paintWalkNodes: 42,
        saveLayers: 3,
      },
      1000,
    );
    flushTick();

    // Per-pass legend surfaces the dominant pass + the counters strip its numbers.
    expect(screen.getAllByText(/tile_paint/).length).toBeGreaterThan(0);
    expect(screen.getByText(/walk: 42/)).toBeTruthy();
    expect(screen.getByText(/save_layers: 3/)).toBeTruthy();
    // The frame was over the 16.7ms budget → over-budget count reflects it.
    expect(screen.getByText(/over budget/)).toBeTruthy();
  });

  it('pins an over-budget spike with its dominant-pass cause', () => {
    render(<PerformanceTabHarness />);

    emit({ totalFrameUs: 98_400, tilePaintUs: 70_000, blitVisibleUs: 12_000 }, 5000);
    flushTick();

    // The spike line surfaces the over-budget RENDER COST (Σ passes = 70+12 = 82ms,
    // NOT totalFrameUs 98.4) + its dominant-pass cause. Scope to the named spike list.
    const spikeList = screen.getByLabelText('Spike list');
    expect(spikeList.textContent).toMatch(/82\.0ms/);
    expect(spikeList.textContent).toMatch(/tile_paint 70\.0ms/);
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
      fireEvent.click(screen.getByRole('button', { name: /tile_paint 70\.0ms/ }));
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
      fireEvent.click(screen.getByRole('button', { name: 'Close paint breakdown' }));
    });
    expect(screen.queryByLabelText('Paint breakdown')).toBeNull();
  });

  it('degrades gracefully while the renderer is loading', () => {
    setProfilerBackend('loading');
    render(<PerformanceTabHarness />);
    expect(screen.getByText(/render-core not active/)).toBeTruthy();
  });

  it('record toggle flips the button + shows the rec indicator', () => {
    render(<PerformanceTabHarness />);

    const recordBtn = screen.getByRole('button', { name: 'record' });
    act(() => {
      fireEvent.click(recordBtn);
    });

    // Now it's a stop button.
    expect(screen.getByRole('button', { name: 'stop + export' })).toBeTruthy();
    // Feed a frame while recording + tick — the rec indicator appears.
    emit({ totalFrameUs: 10_000 }, 100);
    flushTick();
    expect(screen.getByText(/● rec/)).toBeTruthy();
  });

  it('renders the prominent CURRENT-frame readout and updates it', () => {
    render(<PerformanceTabHarness />);

    emitTs({ totalFrameUs: 8_000, tilePaintUs: 6_000 }, { serializeMs: 2 }, 16);
    flushTick();

    const current = screen.getByLabelText('Current frame');
    expect(current.textContent).toMatch(/16ms since/); // dt (muted, .toFixed(0))
    expect(current.textContent).toMatch(/6\.0/); // render cost (Σ passes = 6ms), not wall 8
    expect(current.textContent).toMatch(/tile_paint/); // dominant pass

    // A second frame updates the prominent readout.
    emitTs({ totalFrameUs: 12_000, blitVisibleUs: 9_000 }, { serializeMs: 1 }, 20);
    flushTick();
    expect(screen.getByLabelText('Current frame').textContent).toMatch(/blit_visible/);
  });

  it('shows the frame-budget bar with three buckets (wasm / ts / browser-gap)', () => {
    render(<PerformanceTabHarness />);

    // dt 16, wasm 8ms, ts 4ms → gap 4ms.
    emitTs({ totalFrameUs: 8_000 }, { serializeMs: 4 }, 16);
    flushTick();

    // The budget legend names all three buckets (exact match — 'ts-engine' also
    // appears in the 'ts-engine stages' header below).
    expect(screen.getByText(/frame budget/)).toBeTruthy();
    expect(screen.getByText('wasm-render', { exact: false })).toBeTruthy();
    expect(screen.getByText(/^browser\/gap/)).toBeTruthy();
    // The budget legend's ts-engine entry (with its ms suffix) is distinct from
    // the 'ts-engine stages' header.
    expect(screen.getAllByText(/ts-engine/).length).toBeGreaterThanOrEqual(1);
  });

  it('renders the thread / worker / GPU / LoAF lanes', () => {
    render(<PerformanceTabHarness />);

    emitTs({ totalFrameUs: 8_000, flushSubmitUs: 1_500 }, { serializeMs: 1 }, 16);
    flushTick();

    expect(screen.getByText(/threads \/ lanes/)).toBeTruthy();
    expect(screen.getByText(/^main$/)).toBeTruthy();
    expect(screen.getByText(/image-decode/)).toBeTruthy();
    // Two distinct lanes: the CPU submit cost and the GPU's own time. They were
    // one lane called "gpu" showing `flush_submit`, which is not GPU time.
    expect(screen.getByText(/^submit$/)).toBeTruthy();
    expect(screen.getByText(/^gpu$/)).toBeTruthy();
    expect(screen.getByText(/^loaf$/)).toBeTruthy();
  });
});
