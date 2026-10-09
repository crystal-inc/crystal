import type { CanvasStateBinding } from '../engine/canvasStateBinding';
import { dispatchFocusedEditorKeydown } from '../workspace/currentMainCanvasSession';
import { hasMod } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { isTypingInInput } from '@/shared/utils/keyboard';
import {
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';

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
 * A "zoom to fit" (Shift+1) is exactly that — both sketched in the
 * comments below.
 */

const ZOOM_ACTIONS = {
  in: zoomIn,
  out: zoomOut,
  reset: zoomTo100,
} as const;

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
  {
    matches: (e) => hasMod(e) && isMinus(e),
    action: 'out',
    guardTyping: false,
  },
  {
    matches: (e) => hasMod(e) && e.key === '0',
    action: 'reset',
    guardTyping: false,
  },
  // Bare +/- — only when not typing (bare 0 is just a digit, so it has no row).
  { matches: (e) => !hasMod(e) && isPlus(e), action: 'in', guardTyping: true },
  {
    matches: (e) => !hasMod(e) && isMinus(e),
    action: 'out',
    guardTyping: true,
  },
  // Zoom-to-fit — add a matching 'fit' action to ZOOM_ACTIONS:
  // { matches: (e) => e.shiftKey && e.key === '1', action: 'fit', guardTyping: true },
];

// Module-level so `useKeyDown` binds a STABLE handler — an inline closure gets a
// fresh identity each render and `useWindowEvent` (which deps on `handler`) would
// re-subscribe the window listener on every host render.
export function handleZoomShortcut(
  e: KeyboardEvent,
  binding?: CanvasStateBinding,
): void {
  if (e.defaultPrevented) return;
  const shortcut = ZOOM_SHORTCUTS.find((s) => s.matches(e));
  if (!shortcut) return;
  if (shortcut.guardTyping && isTypingInInput(e.target)) return;
  e.preventDefault(); // handled once, and block the browser's native zoom
  ZOOM_ACTIONS[shortcut.action](binding);
}

function onZoomKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return;
  if (dispatchFocusedEditorKeydown(e)) return;
  handleZoomShortcut(e);
}

export function useZoomKeyboard(): void {
  useKeyDown(onZoomKeyDown);
}
