import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitBoundsToViewport, type ViewportState } from '@repo/engine/geometry';
import { focusBounds } from '@/features/editor/core/operations/interactive/focusBounds';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

/**
 * The real `animateTo` drives `requestAnimationFrame`, so the store would only reach the target
 * some frames later. Replacing it captures the value this function actually computes, which is the
 * whole of what it decides.
 */
const realAnimateTo = useViewportStore.getState().animateTo;
let animated: ViewportState[] = [];

beforeEach(() => {
  animated = [];
  useCanvasViewportSizeStore.getState().setSize(0, 0);
  useCanvasViewportSizeStore
    .getState()
    .setVisible(
      { x: 0, y: 0, width: 0, height: 0 },
      { x: 0, y: 0, width: 0, height: 0 },
    );
  useViewportStore.setState({
    animateTo: vi.fn((target: ViewportState) => {
      animated.push(target);
    }),
  });
});

afterEach(() => {
  useViewportStore.setState({ animateTo: realAnimateTo });
  useViewportStore.getState().resetViewport();
});

describe('focusBounds', () => {
  it('frames the given world rectangle inside the visible canvas rect', () => {
    useCanvasViewportSizeStore.getState().setSize(1200, 800);
    useCanvasViewportSizeStore
      .getState()
      .setVisible(
        { x: 260, y: 40, width: 800, height: 600 },
        { x: 260, y: 40, width: 800, height: 600 },
      );
    const bounds = { x: 1000, y: 200, width: 960, height: 520 };

    focusBounds(bounds);

    const fitted = fitBoundsToViewport(bounds, { width: 800, height: 600 });
    // The visible rect is offset from the surface origin, so the fit has to be shifted by it;
    // otherwise the bounds land centred behind the left panel.
    expect(animated).toEqual([
      { x: fitted.x + 260, y: fitted.y + 40, scale: fitted.scale },
    ]);
  });

  it('reports the same camera a fractional destination will show', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    try {
      useCanvasViewportSizeStore.getState().setSize(1000, 800);
      const shown = focusBounds({ x: 10.1, y: 30.2, width: 10, height: 10 });
      expect(animated[0]).toEqual({ x: 469.8, y: 329.6, scale: 2 });
      expect(shown).toEqual({ x: 470, y: 329.5, scale: 2 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does nothing while the canvas is unmeasured', () => {
    focusBounds({ x: 0, y: 0, width: 100, height: 100 });

    expect(animated).toEqual([]);
  });
});
