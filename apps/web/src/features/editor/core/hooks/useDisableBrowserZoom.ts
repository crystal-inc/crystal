import { hasMod } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';

const ZOOM_KEYS = new Set(['=', '+', '-', '_']);

/** Block native page zoom while mounted. Pinch on macOS trackpads and
 *  Ctrl+wheel on Windows arrive as `wheel` events with `ctrlKey: true`;
 *  `Cmd/Ctrl + {+,-,=,_}` arrive as keydown. `Cmd/Ctrl+0` is left alone
 *  as a recovery hatch in case zoom ever leaks in via the browser menu. */
export function useDisableBrowserZoom() {
  useMountEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (hasMod(e)) e.preventDefault();
    };
    const onKeydown = (e: KeyboardEvent) => {
      if (!hasMod(e)) return;
      if (ZOOM_KEYS.has(e.key)) e.preventDefault();
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeydown);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeydown);
    };
  });
}
