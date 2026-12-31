import { nodeSceneTarget } from '@repo/engine/scene';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createViewportStore,
  useViewportStore,
} from '@/features/editor/core/stores/viewport';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { DEFAULT_VIEWPORT, zoomViewportToPoint } from '@repo/engine/geometry';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const hoveredNodeId = () => {
  const target = useSelectionStore.getState().hoveredTarget;
  return target?.kind === 'node' ? target.nodeId : null;
};

/**
 * Any camera move, pan OR zoom, slides content under a stationary cursor, so the
 * hover set on the last pointermove goes stale. `setViewport` is the single choke
 * point every pan/zoom routes through (wheel/pinch + Cmd/Ctrl +/- + trackpad
 * scroll), so clearing hover here covers them all. Only a true no-op leaves it.
 */
describe('useViewportStore camera move clears hover', () => {
  beforeEach(() => {
    useSelectionStore.setState({
      selection: createSceneSelection(),
      hoveredTarget: null,
      dropTargetFrameId: null,
      editingPathId: null,
    });
    useViewportStore.setState({ ...DEFAULT_VIEWPORT });
  });

  it('clears hoveredId when the scale changes (zoom)', () => {
    useSelectionStore.getState().setHovered(nodeSceneTarget('node-a'));
    useViewportStore
      .getState()
      .setViewport({ scale: DEFAULT_VIEWPORT.scale * 2 });
    expect(hoveredNodeId()).toBeNull();
    expect(useViewportStore.getState().scale).toBe(DEFAULT_VIEWPORT.scale * 2);
  });

  it('clears hoveredId when panning (x/y change)', () => {
    useSelectionStore.getState().setHovered(nodeSceneTarget('node-a'));
    useViewportStore.getState().setViewport({ x: 100, y: -50 });
    expect(hoveredNodeId()).toBeNull();
    expect(useViewportStore.getState().x).toBe(100);
  });

  it('leaves hoveredId alone on a no-op setViewport (nothing changed)', () => {
    useSelectionStore.getState().setHovered(nodeSceneTarget('node-a'));
    useViewportStore.getState().setViewport({ scale: DEFAULT_VIEWPORT.scale });
    expect(hoveredNodeId()).toBe('node-a');
  });
});

describe('viewport origin rebasing', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps hover because the scene did not move on screen', () => {
    useSelectionStore.getState().setHovered(nodeSceneTarget('node-a'));
    const viewport = createViewportStore();
    viewport.getState().rebaseOrigin(80, -20);
    expect(viewport.getState()).toMatchObject({
      x: DEFAULT_VIEWPORT.x + 80,
      y: DEFAULT_VIEWPORT.y - 20,
      scale: DEFAULT_VIEWPORT.scale,
    });
    expect(hoveredNodeId()).toBe('node-a');
  });

  it('preserves an in-flight zoom and its final target across origin changes', () => {
    let tick: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      tick = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const viewport = createViewportStore();
      viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
      viewport.getState().animateTo({ x: 100, y: 50, scale: 2 }, 200);
      viewport.getState().rebaseOrigin(80, -20);
      tick?.(100);
      expect(viewport.getState()).toMatchObject({
        x: 167.5,
        y: 23.75,
        scale: 1.875,
      });
      viewport.getState().rebaseOrigin(-30, 10);
      tick?.(200);
      expect(viewport.getState()).toMatchObject({ x: 150, y: 40, scale: 2 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a camera at rest is on whole device pixels', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const inDevicePixels = (store: ReturnType<typeof createViewportStore>) => {
    const { x, y } = store.getState();
    return { x: x * devicePixelRatio, y: y * devicePixelRatio };
  };
  const expectWhole = (store: ReturnType<typeof createViewportStore>) => {
    const { x, y } = inDevicePixels(store);
    expect(x).toBeCloseTo(Math.round(x), 9);
    expect(y).toBeCloseTo(Math.round(y), 9);
  };

  it.each([1, 1.1, 1.25, 1.5, 2])(
    'after a fit, a restored view and an animation, at density %s',
    (density) => {
      vi.stubGlobal('devicePixelRatio', density);
      vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) =>
        setTimeout(() => tick(performance.now()), 16),
      );
      vi.stubGlobal('cancelAnimationFrame', clearTimeout);
      const store = createViewportStore();
      const target = { x: 531.0231, y: -96.4077, scale: 0.24181 };
      store.getState().setViewport(target);
      expectWhole(store);
      expect(Math.abs(store.getState().x - target.x) * density).toBeLessThan(
        0.5 + 1e-9,
      );
      store.getState().animateTo({ ...target, x: 40.31, scale: 1.7 });
      vi.advanceTimersByTime(300);
      expectWhole(store);
      expect(store.getState().scale).toBe(1.7);
    },
  );

  it('adds up steps smaller than a pixel instead of losing them', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const store = createViewportStore();
    store.getState().setViewport({ x: 0, y: 0, scale: 1 });
    const shown: number[] = [];
    store.subscribe((state) => shown.push(state.x * 2));
    for (let step = 1; step <= 1000; step += 1) {
      store.getState().setViewport(({ x }) => ({ x: x - 0.0813 }));
      expect(
        Math.abs(inDevicePixels(store).x + step * 0.0813 * 2),
      ).toBeLessThanOrEqual(0.5 + 1e-6);
    }
    // One pixel at a time, and no frame for a step that moves nothing.
    expect(shown).toEqual(shown.map((_, index) => -(index + 1)));
    expect(shown).toHaveLength(163);
  });

  it('keeps the point under the pointer exact while zooming, then rests on a pixel', () => {
    vi.stubGlobal('devicePixelRatio', 1);
    const store = createViewportStore();
    const pointer = { x: 431.5, y: 277 };
    const under = () => {
      const { x, y, scale } = store.getState();
      return { x: (pointer.x - x) / scale, y: (pointer.y - y) / scale };
    };
    store.getState().setViewport({ x: 12, y: 34, scale: 1 });
    const start = under();
    for (let round = 0; round < 20; round += 1) {
      for (let step = 0; step < 10; step += 1) {
        store
          .getState()
          .setViewport(
            (camera) =>
              zoomViewportToPoint(
                camera,
                pointer.x,
                pointer.y,
                camera.scale * (round % 2 ? 0.983 : 1.017),
              ),
            'zooming',
          );
        expect(under().x).toBeCloseTo(start.x, 9);
        expect(under().y).toBeCloseTo(start.y, 9);
        vi.advanceTimersByTime(90);
      }
      const { scale } = store.getState();
      vi.advanceTimersByTime(20);
      // At rest: whole, at most half a pixel away, however many zooms went before.
      expectWhole(store);
      expect(store.getState().scale).toBe(scale);
      const off = Math.abs(under().x - start.x) * scale;
      expect(off).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it('finishes a reveal across displays without snapping mid-zoom', () => {
    vi.stubGlobal('devicePixelRatio', 1);
    vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) =>
      setTimeout(() => tick(performance.now()), 16),
    );
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
    const store = createViewportStore();
    store.getState().animateTo({ x: 100.4, y: -7.3, scale: 2 }, 200);
    vi.advanceTimersByTime(80);
    const midway = store.getState();
    vi.stubGlobal('devicePixelRatio', 2);
    midway.refreshViewportDensity();
    expect(store.getState()).toBe(midway);
    vi.advanceTimersByTime(240);
    expect(store.getState()).toMatchObject({ x: 100.5, y: -7.5, scale: 2 });
  });

  it('moves onto the pixels of a new display density without drifting', () => {
    vi.stubGlobal('devicePixelRatio', 1);
    const store = createViewportStore();
    store.getState().setViewport({ x: 10.4, y: 20.6, scale: 1 });
    expect(store.getState()).toMatchObject({ x: 10, y: 21 });
    vi.stubGlobal('devicePixelRatio', 2);
    store.getState().refreshViewportDensity();
    expect(store.getState()).toMatchObject({ x: 10.5, y: 20.5 });
  });
});
