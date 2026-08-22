import type { CSSProperties } from 'react';
import {
  APP_SHELL_BAR_HEIGHT,
  type WorkSurfaceTopExtension,
} from '@/shared/app-shell';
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
 * of the shape the ACTIVE page tab makes, where it stops so the document can be
 * seen arriving.
 *
 * It has to be the bar's surface rather than an effect on the tab: a
 * `backdrop-filter` samples everything painted beneath it, so as long as the
 * bar lays down an opaque rectangle the tab can only ever blur that rectangle.
 * The opening is what puts the renderer — one full-window layer under the whole
 * shell — into the tab's backdrop.
 *
 * The opening is the tab's WHOLE silhouette, its shoulders included, because
 * those shoulders are canvas too: an opening the width of the tab alone leaves
 * the document stopping dead at the two fillets, which is the one place the eye
 * is being told the canvas continues.
 *
 * Background layers rather than a mask with `mask-composite` — plain additive
 * backgrounds behave identically everywhere, which a composited mask does not.
 * Top-of-list paints last, so the two concave notches come first and close the
 * corners back up: those belong to the BAR, and the opening would otherwise
 * square off a shape whose whole point is that it is not square.
 *
 * With no connected tab — no active page, one being dragged, a strip too narrow
 * for the shoulders to fit — there is nothing to open for and the bar is one
 * solid layer.
 */
/**
 * The bar's paint, as background layers, for a given tab silhouette — or the
 * one solid layer when there is no silhouette to open for.
 *
 * Pure and exported so the geometry can be read back exactly. It is the kind of
 * arithmetic whose mistakes are a pixel wide, and the DOM is a poor place to
 * look for those: a stylesheet parser is free to normalise, reorder or drop a
 * layer list it does not fully understand.
 */
export function titlebarSurfaceLayers(
  topExtension: WorkSurfaceTopExtension | null,
  frameLeftOffset = 0,
): CSSProperties {
  const style: CSSProperties = topExtension
    ? (() => {
        const { left, width, shoulderRadius: radius } = topExtension;
        const titlebarLeft = frameLeftOffset + left;
        const openingLeft = titlebarLeft - radius;
        const openingWidth = width + radius * 2;
        const bandTop = APP_SHELL_BAR_HEIGHT - TITLEBAR_CANVAS_PEEK_HEIGHT;
        const notchTop = APP_SHELL_BAR_HEIGHT - radius;
        const notch = (corner: 'left' | 'right') =>
          `radial-gradient(circle at top ${corner}, var(--app-surface-bg) 0 ${radius}px, transparent ${radius}px)`;

        return {
          backgroundImage: [
            notch('left'),
            notch('right'),
            SOLID,
            SOLID,
            `linear-gradient(to bottom, var(--app-surface-bg) ${bandTop}px, transparent)`,
          ].join(', '),
          backgroundPosition: [
            `${openingLeft}px ${notchTop}px`,
            `${titlebarLeft + width}px ${notchTop}px`,
            '0 0',
            `${titlebarLeft + width + radius}px 0`,
            `${openingLeft}px 0`,
          ].join(', '),
          // The trailing column is a full-width layer parked at the opening's
          // far edge. It overshoots the bar and is clipped, which is cheaper
          // than measuring the bar to subtract from — and keeps every value
          // here a plain length.
          backgroundSize: [
            `${radius}px ${radius}px`,
            `${radius}px ${radius}px`,
            `${openingLeft}px 100%`,
            '100% 100%',
            `${openingWidth}px 100%`,
          ].join(', '),
          backgroundRepeat: 'no-repeat',
        };
      })()
    : { backgroundImage: SOLID };

  return style;
}

export function TitlebarSurface({
  frameLeftOffset = 0,
}: {
  frameLeftOffset?: number;
}) {
  const { topExtension } = usePageTabWorkSurfaceExtension();

  return (
    <div
      aria-hidden='true'
      data-editor-titlebar-surface=''
      className='absolute inset-0'
      style={titlebarSurfaceLayers(topExtension, frameLeftOffset)}
    />
  );
}
