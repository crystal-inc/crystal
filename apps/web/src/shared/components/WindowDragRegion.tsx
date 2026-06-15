import type { CSSProperties } from 'react';

import { isMacWindowChrome } from '@/shared/utils/platform';

/**
 * Invisible macOS-only strip pinned to the top of the viewport that lets the
 * user drag the Electron desktop window.
 *
 * The desktop build (`apps/desktop`) creates its window with
 * `titleBarStyle: 'hiddenInset'`, which hides the native title bar. Without an
 * explicit `-webkit-app-region: drag` region there is nothing to grab and the
 * window can't be moved. Every top-level screen (workspace picker, editor)
 * renders one so the window is draggable everywhere — not just inside the
 * editor.
 *
 * Renders nothing off macOS / in the browser (the CSS property is a no-op
 * there anyway). Interactive controls that fall within the top 32px must opt
 * out with `style={{ WebkitAppRegion: 'no-drag' }}`.
 */
export function WindowDragRegion() {
  if (!isMacWindowChrome()) return null;
  return (
    <div
      aria-hidden
      className="fixed left-0 top-0 z-10 h-8 w-full"
      style={{ WebkitAppRegion: 'drag' } as CSSProperties}
    />
  );
}
