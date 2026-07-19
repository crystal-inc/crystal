import { create } from 'zustand';

/**
 * Per-user store tracking the CSS-pixel size of the canvas mount element.
 * Fed by a `ResizeObserver` set up in `CanvasRoot`. Consumed by viewport
 * focus helpers (`focusNodes`, surface `controls.focusBounds`) that need to
 * compute fit-to-bounds math against the visible canvas area, not the full
 * window (which is panel-occluded).
 */
interface CanvasViewportSizeState {
  width: number;
  height: number;
  setSize: (width: number, height: number) => void;
}

export const useCanvasViewportSizeStore = create<CanvasViewportSizeState>((set) => ({
  width: 0,
  height: 0,
  setSize: (width, height) =>
    set((s) => (s.width === width && s.height === height ? s : { ...s, width, height })),
}));
