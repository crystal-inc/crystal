import { hasMod } from '@repo/shared';
import { useKeyDown, useWindowEvent } from '@repo/shared/react';

const ZOOM_KEYS = new Set(['=', '+', '-', '_']);
const WHEEL_OPTIONS: AddEventListenerOptions = { passive: false };

function onWheel(e: WheelEvent) {
  if (hasMod(e)) e.preventDefault();
}

function onKeyDown(e: KeyboardEvent) {
  if (!hasMod(e)) return;
  if (ZOOM_KEYS.has(e.key)) e.preventDefault();
}

/** Block native page zoom while mounted. Pinch on macOS trackpads and
 *  Ctrl+wheel on Windows arrive as `wheel` events with `ctrlKey: true`;
 *  `Cmd/Ctrl + {+,-,=,_}` arrive as keydown. `Cmd/Ctrl+0` is left alone
 *  as a recovery hatch in case zoom ever leaks in via the browser menu. */
export function useDisableBrowserZoom() {
  useWindowEvent('wheel', onWheel, true, WHEEL_OPTIONS);
  useKeyDown(onKeyDown);
}
