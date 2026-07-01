import { hasMod } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { nextZoomLevel, zoomViewportToPoint } from '@repo/engine/geometry';
import { isTypingInInput } from '@/shared/utils/keyboard';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

/** Step the viewport to a keyboard zoom target, anchored at the canvas centre
 *  (the keyboard convention — wheel/pinch anchor at the cursor instead). Applied
 *  INSTANTLY (no animation) so the store's scale updates immediately and rapid
 *  Cmd +/- presses each land their own discrete step. `direction` 0 resets to
 *  100%. */
function applyKeyboardZoom(direction: -1 | 0 | 1): void {
  const { scale, x, y, setViewport } = useViewportStore.getState();
  const { width, height } = useCanvasViewportSizeStore.getState();
  const target = direction === 0 ? 1 : nextZoomLevel(scale, direction);
  setViewport(zoomViewportToPoint({ x, y, scale }, width / 2, height / 2, target));
}

/**
 * Keyboard zoom — the discrete ladder half of the canvas zoom (the continuous
 * pinch/wheel half lives in the renderer's `NavigationHandler`). Owns its keys
 * fully, including blocking the browser's native zoom on the modifier path:
 *
 * - `Cmd/Ctrl` + `+`/`-` → step to the next / previous zoom level (always; a
 *   modifier key is never a typed character, so it fires even inside inputs).
 * - `Cmd/Ctrl` + `0` → reset to 100%.
 * - bare `+`/`-` → same step, but ONLY when not typing (so `-` in a layer name
 *   or canvas text inserts the character instead of zooming). bare `0` is a
 *   no-op (it's a digit).
 *
 * Mount once in the editor layout (alongside `useDisableBrowserZoom`).
 */
// Module-level so `useKeyDown` binds a STABLE handler — an inline closure gets a
// fresh identity each render and `useWindowEvent` (which deps on `handler`) would
// re-subscribe the window listener on every host render.
function onZoomKeyDown(e: KeyboardEvent): void {
  const plus = e.key === '+' || e.key === '=';
  const minus = e.key === '-' || e.key === '_';
  const zero = e.key === '0';
  if (!plus && !minus && !zero) return;

  if (hasMod(e)) {
    e.preventDefault();
    applyKeyboardZoom(plus ? 1 : minus ? -1 : 0);
  } else if (!zero) {
    if (isTypingInInput(e.target)) return;
    applyKeyboardZoom(plus ? 1 : -1);
  }
}

export function useZoomKeyboard(): void {
  useKeyDown(onZoomKeyDown);
}
