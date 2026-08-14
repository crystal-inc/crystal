import { create } from 'zustand';

/** A rectangle in CSS px, relative to the canvas surface's own origin. */
export interface CanvasVisibleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Per-user store tracking the canvas geometry, in CSS px.
 *
 * Two rectangles, and the difference matters:
 *
 * - `width` / `height` — the surface, which spans the whole window (the renderer
 *   is one full-window layer under the shell). Fed by `CanvasRoot`.
 * - `visible` — the gap the opaque chrome leaves, surface-relative. Measured off
 *   the shared work-surface frame rather than hardcoded, since panels are
 *   resizable.
 *
 * Anything that centres on screen — fit-to-bounds, zoom-to-point, the plugin
 * viewport port — must use `visible`, or it centres content behind a panel.
 */
interface CanvasViewportSizeState {
  width: number;
  height: number;
  visible: CanvasVisibleRect;
  setSize: (width: number, height: number) => void;
  setVisible: (rect: CanvasVisibleRect) => void;
}

const sameRect = (a: CanvasVisibleRect, b: CanvasVisibleRect): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export const useCanvasViewportSizeStore = create<CanvasViewportSizeState>((set) => ({
  width: 0,
  height: 0,
  visible: { x: 0, y: 0, width: 0, height: 0 },
  setSize: (width, height) =>
    set((s) => (s.width === width && s.height === height ? s : { ...s, width, height })),
  setVisible: (rect) => set((s) => (sameRect(s.visible, rect) ? s : { ...s, visible: rect })),
}));

/**
 * The rect anything screen-centring should work in.
 *
 * Falls back to the whole surface when nothing has reported an occluded region —
 * the truthful answer for a shell with no chrome over the canvas, or one whose
 * frame has not mounted yet.
 */
export function getCanvasVisibleRect(): CanvasVisibleRect {
  const { width, height, visible } = useCanvasViewportSizeStore.getState();
  return visible.width > 0 && visible.height > 0
    ? visible
    : { x: 0, y: 0, width, height };
}
