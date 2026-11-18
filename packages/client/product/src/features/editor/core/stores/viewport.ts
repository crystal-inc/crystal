import { create } from 'zustand';
import { DEFAULT_VIEWPORT, type ViewportState } from '@repo/engine/geometry';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

interface ViewportStore extends ViewportState {
  setViewport: (partial: Partial<ViewportState>) => void;
  /** Move the local coordinate origin while preserving the scene on screen. */
  rebaseOrigin: (dx: number, dy: number) => void;
  setPresentationOrigin: (x: number, y: number) => void;
  captureViewport: () => ViewportState;
  restoreViewport: (viewport: ViewportState) => void;
  resetViewport: () => void;
  animateTo: (target: ViewportState, durationMs?: number) => void;
  cancelAnimation: () => void;
}

export function createViewportStore(selection = useSelectionStore) {
  let animFrameId: number | null = null;
  let animationOriginX = 0;
  let animationOriginY = 0;
  // Code renders the same scene in a pane-local surface. Persistence and mode
  // transitions use the window camera, independent of that surface's placement.
  let presentationX = 0;
  let presentationY = 0;
  function cancelAnim() {
    animationOriginX = 0;
    animationOriginY = 0;
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
  }
  const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

  return create<ViewportStore>((set, get) => ({
    ...DEFAULT_VIEWPORT,
    setViewport: (partial) => {
      cancelAnim();
      const prev = get();
      set((state) => ({ ...state, ...partial }));
      const next = get();
      // Any camera move — pan OR zoom — slides content under a stationary cursor
      // (a trackpad two-finger scroll, a wheel/pinch, or Cmd/Ctrl +/-), so the
      // hover set on the last pointermove is stale: the outline would cling to a
      // node the cursor no longer covers. Clear it here, the single choke point
      // every pan/zoom routes through; the next pointermove recomputes hover.
      // Only reach into the selection store when there's actually a hover to drop
      // (mirrors SelectionHandler's guard) — so a pan/zoom STREAM does nothing after
      // the first frame; the reads above are O(1) ref lookups, no allocation.
      if (next.x !== prev.x || next.y !== prev.y || next.scale !== prev.scale) {
        const currentSelection = selection.getState();
        if (currentSelection.hoveredTarget !== null)
          currentSelection.setHovered(null);
      }
    },
    rebaseOrigin: (dx, dy) => {
      if (dx === 0 && dy === 0) return;
      // This is a coordinate change, not navigation: keep hover and any zoom
      // animation, including its target, in the same screen-space position.
      if (animFrameId !== null) {
        animationOriginX += dx;
        animationOriginY += dy;
      }
      set((state) => ({ x: state.x + dx, y: state.y + dy }));
    },
    setPresentationOrigin: (x, y) => {
      const dx = presentationX - x;
      const dy = presentationY - y;
      presentationX = x;
      presentationY = y;
      get().rebaseOrigin(dx, dy);
    },
    captureViewport: () => {
      const { x, y, scale } = get();
      return { x: x + presentationX, y: y + presentationY, scale };
    },
    restoreViewport: ({ x, y, scale }) =>
      get().setViewport({ x: x - presentationX, y: y - presentationY, scale }),
    resetViewport: () => {
      cancelAnim();
      set({
        x: DEFAULT_VIEWPORT.x - presentationX,
        y: DEFAULT_VIEWPORT.y - presentationY,
        scale: DEFAULT_VIEWPORT.scale,
      });
    },
    cancelAnimation: cancelAnim,
    animateTo: (target, durationMs = 200) => {
      cancelAnim();
      if (durationMs <= 0) {
        set(target);
        return;
      }
      const start = performance.now();
      const from = { x: get().x, y: get().y, scale: get().scale };
      // tick uses `set` directly — going through `setViewport` would cancel
      // the animation on every frame.
      const tick = (now: number) => {
        const p = Math.max(0, Math.min(1, (now - start) / durationMs));
        const e = easeOutCubic(p);
        set({
          x: from.x + (target.x - from.x) * e + animationOriginX,
          y: from.y + (target.y - from.y) * e + animationOriginY,
          scale: from.scale + (target.scale - from.scale) * e,
        });
        animFrameId = p < 1 ? requestAnimationFrame(tick) : null;
      };
      animFrameId = requestAnimationFrame(tick);
    },
  }));
}

export const useViewportStore = createViewportStore();
