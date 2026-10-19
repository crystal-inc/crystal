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
 * Three rectangles, and the differences matter:
 *
 * - `width` / `height` — the surface, which spans the whole window (the renderer
 *   is one full-window layer under the shell). Fed by `CanvasRoot`.
 * - `visible` — the gap the opaque chrome leaves, surface-relative. Measured off
 *   the shared work-surface frame rather than hardcoded, since panels are
 *   resizable.
 * - `reserved` — the same gap counted as if nothing were DOCKED into the work
 *   row: a docked space takes its width out of the frame, so `visible` narrows
 *   AND its origin moves, while this one stays where the shell laid the canvas
 *   out.
 *
 * Anything that centres on screen — fit-to-bounds, zoom-to-point, the plugin
 * viewport port — must use `visible`, or it centres content behind a panel.
 *
 * `reserved` is for the opposite question: what does NOT move when a panel
 * opens. Opening a docked space never re-aims the camera — the content stays
 * put and the space covers whatever it covers — so anything that fixes a camera
 * has to be measured against the canvas the shell reserves, or the same request
 * lands the scene in two different places depending on which panels happened to
 * be open at the time.
 */
interface CanvasViewportSizeState {
  width: number;
  height: number;
  originX: number;
  originY: number;
  setOrigin(x: number, y: number): void;
  visible: CanvasVisibleRect;
  reserved: CanvasVisibleRect;
  setSize: (width: number, height: number) => void;
  setVisible: (visible: CanvasVisibleRect, reserved: CanvasVisibleRect) => void;
}

const sameRect = (a: CanvasVisibleRect, b: CanvasVisibleRect): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export const createCanvasViewportSizeStore = () =>
  create<CanvasViewportSizeState>((set) => ({
    width: 0,
    height: 0,
    originX: 0,
    originY: 0,
    setOrigin: (originX, originY) =>
      set((state) =>
        state.originX === originX && state.originY === originY
          ? state
          : { originX, originY },
      ),
    visible: { x: 0, y: 0, width: 0, height: 0 },
    reserved: { x: 0, y: 0, width: 0, height: 0 },
    setSize: (width, height) =>
      set((s) =>
        s.width === width && s.height === height ? s : { ...s, width, height },
      ),
    setVisible: (visible, reserved) =>
      set((s) =>
        sameRect(s.visible, visible) && sameRect(s.reserved, reserved)
          ? s
          : { ...s, visible, reserved },
      ),
  }));

export const useCanvasViewportSizeStore = createCanvasViewportSizeStore();
/**
 * The rect anything screen-centring should work in.
 *
 * Falls back to the whole surface when nothing has reported an occluded region —
 * the truthful answer for a shell with no chrome over the canvas, or one whose
 * frame has not mounted yet.
 */
export function getCanvasVisibleRect(
  store: Pick<
    typeof useCanvasViewportSizeStore,
    'getState'
  > = useCanvasViewportSizeStore,
): CanvasVisibleRect {
  const { width, height, visible } = store.getState();
  return visible.width > 0 && visible.height > 0
    ? visible
    : { x: 0, y: 0, width, height };
}

/**
 * The rect a fixed camera should be measured against — the canvas the shell
 * reserves, whatever is docked into it right now.
 *
 * Same fallback as {@link getCanvasVisibleRect}, and for the same reason: an
 * unmeasured frame reports the whole surface rather than a rectangle nobody
 * published.
 */
export function getCanvasReservedRect(): CanvasVisibleRect {
  const { width, height, reserved } = useCanvasViewportSizeStore.getState();
  return reserved.width > 0 && reserved.height > 0
    ? reserved
    : { x: 0, y: 0, width, height };
}
