import type { CanvasSession } from '../workspace/canvasSession';
import { dispatchFocusedEditorKeydown } from '../workspace/currentMainCanvasSession';
import { hasMod, hasPrimaryModifier, isInputOwnedEvent } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { matchesShortcut } from '@/shared/utils/keyboard';
import {
  fitCanvas,
  fitSelection,
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';

/**
 * Keyboard zoom: the discrete ladder half of the canvas zoom (the continuous
 * pinch/wheel half lives in the renderer's `NavigationHandler`). Applied
 * INSTANTLY (no animation) so the store's scale updates immediately and rapid
 * presses each land their own step. Mount once in the editor layout (alongside
 * `useDisableBrowserZoom`).
 *
 * Two extension points keep adding a shortcut a one-liner:
 *   1. a new ACTION (what the viewport becomes) → add an entry to `ZOOM_ACTIONS`;
 *   2. a new KEY BINDING (which keys trigger it) → add a `ZOOM_SHORTCUTS` row.
 */

const ZOOM_ACTIONS = {
  in: (canvas?: CanvasSession) => zoomIn(canvas?.binding),
  out: (canvas?: CanvasSession) => zoomOut(canvas?.binding),
  reset: (canvas?: CanvasSession) => zoomTo100(canvas?.binding),
  fit: (canvas?: CanvasSession) => fitCanvas(canvas),
  'fit-selection': (canvas?: CanvasSession) => fitSelection(canvas),
} as const;

type ZoomAction = keyof typeof ZOOM_ACTIONS;

const isPlus = (e: KeyboardEvent) => e.key === '+' || e.key === '=';
const isMinus = (e: KeyboardEvent) => e.key === '-' || e.key === '_';

/** Shift + digit alone: neither Cmd nor Ctrl, on any platform. */
const isShiftDigit = (e: KeyboardEvent, digit: string) =>
  !e.metaKey &&
  !e.ctrlKey &&
  matchesShortcut(e, { key: digit, modifiers: ['shift'] });

interface ZoomShortcut {
  /** True when this event triggers the shortcut. */
  matches: (e: KeyboardEvent) => boolean;
  action: ZoomAction;
}

const ZOOM_SHORTCUTS: readonly ZoomShortcut[] = [
  // Cmd/Ctrl + +/-/0, when the canvas owns keyboard input.
  { matches: (e) => hasPrimaryModifier(e) && isPlus(e), action: 'in' },
  {
    matches: (e) => hasPrimaryModifier(e) && isMinus(e),
    action: 'out',
  },
  {
    matches: (e) => hasPrimaryModifier(e) && e.key === '0',
    action: 'reset',
  },
  // Bare +/-: neither Cmd nor Ctrl held, and only when not typing (bare 0 is
  // just a digit, so it has no row).
  { matches: (e) => !hasMod(e) && isPlus(e), action: 'in' },
  {
    matches: (e) => !hasMod(e) && isMinus(e),
    action: 'out',
  },
  // Shift+1 / Shift+2: fit everything, fit the selection. Matched by
  // the physical digit, since Shift turns it into a layout-specific symbol.
  { matches: (e) => isShiftDigit(e, '1'), action: 'fit' },
  { matches: (e) => isShiftDigit(e, '2'), action: 'fit-selection' },
];

// Module-level so `useKeyDown` binds a STABLE handler: an inline closure gets a
// fresh identity each render and `useWindowEvent` (which deps on `handler`) would
// re-subscribe the window listener on every host render.
export function handleZoomShortcut(
  e: KeyboardEvent,
  canvas?: CanvasSession,
): void {
  if (isInputOwnedEvent(e)) return;
  const shortcut = ZOOM_SHORTCUTS.find((s) => s.matches(e));
  if (!shortcut) return;
  e.preventDefault(); // handled once, and block the browser's native zoom
  ZOOM_ACTIONS[shortcut.action](canvas);
}

function onZoomKeyDown(e: KeyboardEvent): void {
  if (isInputOwnedEvent(e)) return;
  if (dispatchFocusedEditorKeydown(e)) return;
  handleZoomShortcut(e);
}

export function useZoomKeyboard(): void {
  useKeyDown(onZoomKeyDown);
}
