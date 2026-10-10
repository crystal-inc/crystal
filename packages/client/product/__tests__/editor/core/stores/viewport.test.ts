import { nodeSceneTarget } from '@repo/engine/scene';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createViewportStore,
  useViewportStore,
} from '@/features/editor/core/stores/viewport';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const hoveredNodeId = () => {
  const target = useSelectionStore.getState().hoveredTarget;
  return target?.kind === 'node' ? target.nodeId : null;
};

/**
 * Any camera move — pan OR zoom — slides content under a stationary cursor, so the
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
