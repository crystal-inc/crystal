import { useCallback } from 'react';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { mountEmptyCanvasMark } from '@/features/editor/core/empty-canvas/mountEmptyCanvasMark';

/**
 * The first-use mark of a newly-created empty page. It is drawn BY THE RENDERER, into this
 * canvas's own scene, rather than laid over the canvas in the DOM: on the native host the renderer
 * paints under the webview, so a DOM mark would sit above every selection, marquee and creation
 * preview. This element only holds the mark's lifetime: mounted, the mark is on the canvas;
 * unmounted, it is gone.
 */
export function EmptyCanvasIntro() {
  const session = useCanvasSession();
  const attach = useCallback(
    (element: HTMLSpanElement | null) =>
      element ? mountEmptyCanvasMark(session) : undefined,
    [session],
  );
  return <span ref={attach} hidden data-empty-canvas-intro='' />;
}
