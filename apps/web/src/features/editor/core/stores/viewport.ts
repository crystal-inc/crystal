import { create } from 'zustand';
import { DEFAULT_VIEWPORT, type ViewportState } from '@repo/engine/geometry';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

let animFrameId: number | null = null;
function cancelAnim() {
  if (animFrameId !== null) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
}
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

interface ViewportStore extends ViewportState {
  setViewport: (partial: Partial<ViewportState>) => void;
  resetViewport: () => void;
  animateTo: (target: ViewportState, durationMs?: number) => void;
  cancelAnimation: () => void;
}

export const useViewportStore = create<ViewportStore>((set, get) => ({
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
    // `setHovered` no-ops when already null, so a pan/zoom stream stays cheap.
    if (next.x !== prev.x || next.y !== prev.y || next.scale !== prev.scale) {
      useSelectionStore.getState().setHovered(null);
    }
  },
  resetViewport: () => {
    cancelAnim();
    set(DEFAULT_VIEWPORT);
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
      const p = Math.min(1, (now - start) / durationMs);
      const e = easeOutCubic(p);
      set({
        x: from.x + (target.x - from.x) * e,
        y: from.y + (target.y - from.y) * e,
        scale: from.scale + (target.scale - from.scale) * e,
      });
      animFrameId = p < 1 ? requestAnimationFrame(tick) : null;
    };
    animFrameId = requestAnimationFrame(tick);
  },
}));
