import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Bounds } from '@repo/engine/geometry';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import { createViewportPort } from '@/features/plugin-host/core/ports/viewportPort';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

/** A minimal fake surface exposing only what the viewport port touches. */
function makeSurface(rendered: Record<string, Bounds>) {
  const focusBounds = vi.fn();
  const getRenderedBounds = vi.fn(async (id: string) => rendered[id] ?? null);
  const surface = {
    reads: { getRenderedBounds },
    controls: { focusBounds },
  } as unknown as WorkspaceSurface;
  return { surface, focusBounds, getRenderedBounds };
}

describe('viewportPort', () => {
  beforeEach(() => {
    // canvas 800×600, identity pan/scale.
    useCanvasViewportSizeStore.setState({ width: 800, height: 600 });
    useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
  });

  it('scrollAndZoomIntoView unions the nodes rendered bounds → focusBounds', async () => {
    const { surface, focusBounds } = makeSurface({
      a: { x: 0, y: 0, width: 100, height: 50 },
      b: { x: 200, y: 100, width: 50, height: 50 },
    });
    const port = createViewportPort(surface);

    port.focusBounds(['a', 'b']);

    await vi.waitFor(() => expect(focusBounds).toHaveBeenCalledTimes(1));
    expect(focusBounds).toHaveBeenCalledWith({
      x: 0,
      y: 0,
      width: 250,
      height: 150,
    });
  });

  it('does not focus when no node resolves to bounds', async () => {
    const { surface, focusBounds } = makeSurface({});
    const port = createViewportPort(surface);
    port.focusBounds(['ghost']);
    // give the async resolution a tick
    await new Promise((r) => setTimeout(r, 0));
    expect(focusBounds).not.toHaveBeenCalled();
  });

  it('reads center (world point at canvas center) + zoom', () => {
    useViewportStore.setState({ x: 0, y: 0, scale: 2 });
    const { surface } = makeSurface({});
    const port = createViewportPort(surface);
    // center pixel (400,300) → world ((400-0)/2, (300-0)/2) = (200,150); zoom = scale.
    expect(port.getViewport()).toEqual({ x: 200, y: 150, zoom: 2 });
  });

  it('keeps fractional center steps made through plugin reads and writes', () => {
    const { surface } = makeSurface({});
    const port = createViewportPort(surface);
    port.setCenter(100, 100);
    for (let i = 0; i < 64; i++) {
      const { x, y } = port.getViewport();
      port.setCenter(x + 0.125, y);
    }
    expect(port.getViewport()).toEqual({ x: 108, y: 100, zoom: 1 });
    expect(useViewportStore.getState().x).toBe(292);
  });

  it.each([1, 2])(
    'keeps the visible centre through a plugin zoom at %ix',
    (dpr) => {
      vi.stubGlobal('devicePixelRatio', dpr);
      try {
        const port = createViewportPort(makeSurface({}).surface);
        for (const zoom of [1, 256]) {
          useViewportStore
            .getState()
            .setViewport({ x: 0.49 / dpr, y: -0.49 / dpr, scale: 0.0149 });
          const before = useViewportStore.getState();
          port.setZoom(zoom);
          const after = useViewportStore.getState();
          expect(after.scale).toBe(zoom);
          for (const [axis, center] of [
            ['x', 400],
            ['y', 300],
          ] as const) {
            const point = (center - before[axis]) / before.scale;
            expect(
              Math.abs((after[axis] + point * zoom - center) * dpr),
            ).toBeLessThanOrEqual(0.500001);
          }
        }
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each([1, 2])('accumulates small plugin zoom steps at %ix', (dpr) => {
    vi.stubGlobal('devicePixelRatio', dpr);
    try {
      const port = createViewportPort(makeSurface({}).surface);
      for (let i = 1; i <= 2000; i++) port.setZoom(1 + i / 2000);
      expect(port.getViewport().x).toBeCloseTo(400, 6);
      expect(port.getViewport().y).toBeCloseTo(300, 6);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('setCenter / setZoom write through the store, preserving center on zoom', () => {
    const { surface } = makeSurface({});
    const port = createViewportPort(surface);

    port.setCenter(100, 100); // scale 1 → x = 400 - 100 = 300, y = 300 - 100 = 200
    expect(useViewportStore.getState()).toMatchObject({
      x: 300,
      y: 200,
      scale: 1,
    });

    port.setZoom(2); // center (100,100) held → x = 400 - 200 = 200, y = 300 - 200 = 100
    expect(useViewportStore.getState()).toMatchObject({
      x: 200,
      y: 100,
      scale: 2,
    });
    expect(port.getViewport()).toEqual({ x: 100, y: 100, zoom: 2 });
  });
});
