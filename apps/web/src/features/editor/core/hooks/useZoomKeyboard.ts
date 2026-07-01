import { hasMod } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { nextZoomLevel, zoomViewportToPoint, type ViewportState } from '@repo/engine/geometry';
import { isTypingInInput } from '@/shared/utils/keyboard';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

/**
 * Keyboard zoom — the discrete ladder half of the canvas zoom (the continuous
 * pinch/wheel half lives in the renderer's `NavigationHandler`). Applied
 * INSTANTLY (no animation) so the store's scale updates immediately and rapid
 * presses each land their own step. Mount once in the editor layout (alongside
 * `useDisableBrowserZoom`).
 *
 * Two extension points keep adding a shortcut a one-liner:
 *   1. a new ACTION (what the viewport becomes) → add an entry to `ZOOM_ACTIONS`;
 *   2. a new KEY BINDING (which keys trigger it) → add a `ZOOM_SHORTCUTS` row.
 * A Figma-style "zoom to fit" (Shift+1) is exactly that — both sketched in the
 * comments below.
 */

/** Zoom to `targetScale`, anchored at the canvas centre (the keyboard convention;
 *  wheel/pinch anchor at the cursor instead). */
function centeredZoom(targetScale: number): ViewportState {
  const { scale, x, y } = useViewportStore.getState();
  const { width, height } = useCanvasViewportSizeStore.getState();
  return zoomViewportToPoint({ x, y, scale }, width / 2, height / 2, targetScale);
}

/**
 * Named zoom actions — each computes the NEXT viewport from the current one.
 * A bounds-framing action ('fit' / 'zoom to selection') would read the scene or
 * selection itself and return a full scale + pan, e.g.:
 *   fit: () => fitViewportToBounds(sceneBounds(), canvasSize()),
 */
const ZOOM_ACTIONS = {
  in: () => centeredZoom(nextZoomLevel(useViewportStore.getState().scale, 1)),
  out: () => centeredZoom(nextZoomLevel(useViewportStore.getState().scale, -1)),
  reset: () => centeredZoom(1),
} satisfies Record<string, () => ViewportState>;

type ZoomAction = keyof typeof ZOOM_ACTIONS;

const isPlus = (e: KeyboardEvent) => e.key === '+' || e.key === '=';
const isMinus = (e: KeyboardEvent) => e.key === '-' || e.key === '_';

interface ZoomShortcut {
  /** True when this event triggers the shortcut. */
  matches: (e: KeyboardEvent) => boolean;
  action: ZoomAction;
  /** Bare-key shortcuts are skipped while typing (so `-` inserts a character);
   *  modifier shortcuts leave this off (a modifier is never a typed character). */
  guardTyping: boolean;
}

const ZOOM_SHORTCUTS: readonly ZoomShortcut[] = [
  // Cmd/Ctrl + +/-/0 — fires even inside inputs; blocks the browser's native zoom.
  { matches: (e) => hasMod(e) && isPlus(e), action: 'in', guardTyping: false },
  { matches: (e) => hasMod(e) && isMinus(e), action: 'out', guardTyping: false },
  { matches: (e) => hasMod(e) && e.key === '0', action: 'reset', guardTyping: false },
  // Bare +/- — only when not typing (bare 0 is just a digit, so it has no row).
  { matches: (e) => !hasMod(e) && isPlus(e), action: 'in', guardTyping: true },
  { matches: (e) => !hasMod(e) && isMinus(e), action: 'out', guardTyping: true },
  // Figma-style zoom-to-fit — add a matching 'fit' action to ZOOM_ACTIONS:
  // { matches: (e) => e.shiftKey && e.key === '1', action: 'fit', guardTyping: true },
];

// Module-level so `useKeyDown` binds a STABLE handler — an inline closure gets a
// fresh identity each render and `useWindowEvent` (which deps on `handler`) would
// re-subscribe the window listener on every host render.
function onZoomKeyDown(e: KeyboardEvent): void {
  const shortcut = ZOOM_SHORTCUTS.find((s) => s.matches(e));
  if (!shortcut) return;
  if (shortcut.guardTyping && isTypingInInput(e.target)) return;
  if (hasMod(e)) e.preventDefault(); // block the browser's native zoom
  useViewportStore.getState().setViewport(ZOOM_ACTIONS[shortcut.action]());
}

export function useZoomKeyboard(): void {
  useKeyDown(onZoomKeyDown);
}
