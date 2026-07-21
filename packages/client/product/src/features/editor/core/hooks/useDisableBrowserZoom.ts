import { hasMod } from '@repo/shared';
import { useWindowEvent } from '@repo/shared/react';

const WHEEL_OPTIONS: AddEventListenerOptions = { passive: false };

function onWheel(e: WheelEvent) {
  if (hasMod(e)) e.preventDefault();
}

/** Block the browser's native pinch / Ctrl-scroll PAGE zoom while the editor is
 *  mounted — these arrive as `wheel` events with `ctrlKey: true` (the canvas
 *  zoom action itself runs in the renderer's `NavigationHandler`). The keyboard
 *  zoom keys (`Cmd +/-/0`, bare `+/-`) are owned by `useZoomKeyboard`, which
 *  preventDefaults them itself — so this hook no longer touches keydown.
 *  Mounted only in the editor layout, so other screens keep native zoom. */
export function useDisableBrowserZoom() {
  useWindowEvent('wheel', onWheel, true, WHEEL_OPTIONS);
}
