import type { CSSProperties } from 'react';
import { usePageTabWorkSurfaceExtension } from './page-tabs/PageTabWorkSurfaceBridge';

/**
 * How far the document is allowed up into the active tab. Short on purpose:
 * enough that the tab is not sliced off the canvas, not so much that the tab
 * stops being a tab and its name stops being readable.
 */
export const TITLEBAR_CANVAS_PEEK_HEIGHT = 10;

const SOLID = 'linear-gradient(var(--app-surface-bg), var(--app-surface-bg))';

/**
 * The editor titlebar's surface — everywhere opaque except the last few pixels
 * under the ACTIVE page tab, where it stops so the document can be seen
 * arriving.
 *
 * It has to be the bar's surface rather than an effect on the tab: a
 * `backdrop-filter` samples everything painted beneath it, so as long as the
 * bar lays down an opaque rectangle the tab can only ever blur that rectangle.
 * The opening is what puts the renderer — one full-window layer under the whole
 * shell — into the tab's backdrop.
 *
 * Three background layers rather than a mask with `mask-composite`: the columns
 * either side of the tab, then the tab's own column carrying the vertical fade.
 * Plain additive backgrounds behave identically everywhere, which a composited
 * mask does not, and the geometry reads the same either way.
 *
 * With no connected tab — no active page, one being dragged, a strip too narrow
 * for the shoulders to fit — there is nothing to open for and the bar is one
 * solid layer.
 */
export function TitlebarSurface() {
  const { topExtension } = usePageTabWorkSurfaceExtension();

  const style: CSSProperties = topExtension
    ? (() => {
        const { left, width } = topExtension;
        const trailing = left + width;
        return {
          backgroundImage: [
            SOLID,
            SOLID,
            `linear-gradient(to bottom, var(--app-surface-bg) calc(100% - ${TITLEBAR_CANVAS_PEEK_HEIGHT}px), transparent)`,
          ].join(', '),
          // The trailing column is a full-width layer parked at the tab's far
          // edge. It overshoots the bar and is clipped, which is cheaper than
          // measuring the bar to subtract from — and keeps every value here a
          // plain length.
          backgroundPosition: `0 0, ${trailing}px 0, ${left}px 0`,
          backgroundSize: `${left}px 100%, 100% 100%, ${width}px 100%`,
          backgroundRepeat: 'no-repeat',
        };
      })()
    : { backgroundImage: SOLID };

  return (
    <div
      aria-hidden='true'
      data-editor-titlebar-surface=''
      className='absolute inset-0'
      style={style}
    />
  );
}
