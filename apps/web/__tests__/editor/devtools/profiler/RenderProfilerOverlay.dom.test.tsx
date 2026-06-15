import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import type { FrameMetricsSnapshot } from '@repo/renderer';
import { RenderProfilerOverlay } from '@/features/editor/devtools/profiler/RenderProfilerOverlay';
import {
  publishFrameMetrics,
  setProfilerBackend,
} from '@/features/editor/devtools/profiler/frameMetricsBus';
import type { ProfilerFrame } from '@/features/editor/devtools/profiler/profilerReducers';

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
    effectBakeUs: 0,
    tilePaintUs: 0,
    blitVisibleUs: 0,
    blitBackdropUs: 0,
    blitChromeUs: 0,
    flushSubmitUs: 0,
    totalFrameUs: 0,
  } satisfies FrameMetricsSnapshot;
  return { ...zero, ...over };
}

function emit(over: Partial<FrameMetricsSnapshot>, timestampMs = 0): void {
  const frame: ProfilerFrame = { snapshot: snap(over), timestampMs, deltaMs: 16 };
  act(() => publishFrameMetrics(frame));
}

/** Advance the 10Hz refresh tick (REFRESH_MS = 100) wrapped in act. */
function flushTick(): void {
  act(() => vi.advanceTimersByTime(120));
}

beforeEach(() => {
  vi.useFakeTimers();
  setProfilerBackend('render-core');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setProfilerBackend('loading');
});

/** Open the overlay via the hotkey. */
function openOverlay(): void {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', metaKey: true, shiftKey: true }));
  });
}

describe('RenderProfilerOverlay', () => {
  it('is hidden until toggled and the hotkey toggles visibility', () => {
    render(<RenderProfilerOverlay />);
    expect(screen.queryByRole('dialog', { name: 'Render profiler' })).toBeNull();

    openOverlay();
    expect(screen.getByRole('dialog', { name: 'Render profiler' })).toBeTruthy();

    // Toggle closes it.
    openOverlay();
    expect(screen.queryByRole('dialog', { name: 'Render profiler' })).toBeNull();
  });

  it('renders fed per-pass + counter metrics under the render-core backend', () => {
    render(<RenderProfilerOverlay />);
    openOverlay();

    // Feed a frame dominated by tile_paint, then advance the refresh tick.
    emit({ totalFrameUs: 20_000, tilePaintUs: 18_000, blitVisibleUs: 2_000, paintWalkNodes: 42, saveLayers: 3 }, 1000);
    flushTick();

    // Per-pass legend surfaces the dominant pass + the counters strip its numbers.
    expect(screen.getAllByText(/tile_paint/).length).toBeGreaterThan(0);
    expect(screen.getByText(/walk: 42/)).toBeTruthy();
    expect(screen.getByText(/save_layers: 3/)).toBeTruthy();
    // The frame was over the 16.7ms budget → over-budget count reflects it.
    expect(screen.getByText(/over budget/)).toBeTruthy();
  });

  it('pins an over-budget spike with its dominant-pass cause', () => {
    render(<RenderProfilerOverlay />);
    openOverlay();

    emit({ totalFrameUs: 98_400, tilePaintUs: 70_000, blitVisibleUs: 12_000 }, 5000);
    flushTick();

    expect(screen.getByText(/98\.4ms/)).toBeTruthy();
    expect(screen.getByText(/tile_paint 70\.0ms/)).toBeTruthy();
  });

  it('degrades gracefully under the PixiJS backend', () => {
    setProfilerBackend('pixi');
    render(<RenderProfilerOverlay />);
    openOverlay();
    expect(screen.getByText(/render-core not active/)).toBeTruthy();
  });

  it('record toggle flips the button + shows the rec indicator', () => {
    render(<RenderProfilerOverlay />);
    openOverlay();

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
});
