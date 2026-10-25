import type { CSSProperties } from 'react';
import {
  APP_SHELL_BAR_HEIGHT,
  type WorkSurfaceTopExtension,
} from '@/shared/app-shell';
import { usePageTabWorkSurfaceExtension } from './page-tabs/PageTabWorkSurfaceBridge';

const SOLID = 'linear-gradient(var(--app-shell-bg), var(--app-shell-bg))';

/**
 * The editor titlebar's surface — the shell's colour everywhere except the
 * complete shape of the ACTIVE page tab, which is the white card's. The renderer already spans the full window below the
 * shell, so leaving that silhouette unpainted reveals the real canvas rather
 * than a sampled, blurred, or colour-matched substitute.
 *
 * The cutout belongs to the bar's surface rather than to an effect on the tab.
 * Background layers rather than a composited mask keep the result identical in
 * Chromium and WKWebView. Four radial layers paint only the OUTSIDE of the two
 * rounded tab corners and the INSIDE of the two concave shoulder notches. Five
 * rectangular layers fill the remaining titlebar around them; none overlaps
 * the tab interior.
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
  /**
   * Paint for the tab's silhouette itself. Absent, the silhouette is left
   * unpainted so the canvas below shows through; given, it is filled — the
   * one case being a split, where the tab merges into the panes' tray and no
   * canvas lies under it.
   */
  silhouetteFill?: string,
): CSSProperties {
  const style: CSSProperties = topExtension
    ? (() => {
        const { left, width, height, shoulderRadius, topRadius } = topExtension;
        const titlebarLeft = frameLeftOffset + left;
        const titlebarRight = titlebarLeft + width;
        const openingLeft = titlebarLeft - shoulderRadius;
        const openingRight = titlebarRight + shoulderRadius;
        const openingWidth = width + shoulderRadius * 2;
        const tabTop = APP_SHELL_BAR_HEIGHT - height;
        const shoulderTop = APP_SHELL_BAR_HEIGHT - shoulderRadius;
        const flankHeight = shoulderTop - tabTop;
        const topCorner = (corner: 'left' | 'right') =>
          corner === 'left'
            ? `radial-gradient(circle at bottom right, transparent 0 ${topRadius}px, var(--app-shell-bg) ${topRadius}px)`
            : `radial-gradient(circle at bottom left, transparent 0 ${topRadius}px, var(--app-shell-bg) ${topRadius}px)`;
        const shoulderNotch = (corner: 'left' | 'right') =>
          `radial-gradient(circle at top ${corner}, var(--app-shell-bg) 0 ${shoulderRadius}px, transparent ${shoulderRadius}px)`;

        // Listed LAST, so it is the bottom layer: every layer above it paints
        // the bar's own colour over the parts of the opening that are not the
        // tab, and what is left showing is exactly the silhouette.
        const fill = silhouetteFill
          ? {
              image: `linear-gradient(${silhouetteFill}, ${silhouetteFill})`,
              position: `${openingLeft}px ${tabTop}px`,
              size: `${openingWidth}px ${height}px`,
            }
          : null;

        // Close the opening outside the scrolling strip. The full tab shape
        // still moves underneath these opaque columns instead of disconnecting.
        const viewport = topExtension.viewport;
        const clippedColumns = viewport
          ? [
              {
                image:
                  'linear-gradient(to right, var(--app-shell-bg) ' +
                  (frameLeftOffset + viewport.left) +
                  'px, transparent ' +
                  (frameLeftOffset + viewport.left + (viewport.fadeLeft ?? 0)) +
                  'px)',
                position: '0 0',
                size: '100% 100%',
              },
              {
                image:
                  'linear-gradient(to right, transparent ' +
                  (frameLeftOffset +
                    viewport.right -
                    (viewport.fadeRight ?? 0)) +
                  'px, var(--app-shell-bg) ' +
                  (frameLeftOffset + viewport.right) +
                  'px)',
                position: '0 0',
                size: '100% 100%',
              },
            ]
          : [];

        return {
          backgroundImage: [
            ...clippedColumns.map((column) => column.image),
            topCorner('left'),
            topCorner('right'),
            shoulderNotch('left'),
            shoulderNotch('right'),
            SOLID,
            SOLID,
            SOLID,
            SOLID,
            SOLID,
            ...(fill ? [fill.image] : []),
          ].join(', '),
          backgroundPosition: [
            ...clippedColumns.map((column) => column.position),
            `${titlebarLeft}px ${tabTop}px`,
            `${titlebarRight - topRadius}px ${tabTop}px`,
            `${openingLeft}px ${shoulderTop}px`,
            `${titlebarRight}px ${shoulderTop}px`,
            '0 0',
            `${openingRight}px 0`,
            `${openingLeft}px ${tabTop}px`,
            `${titlebarRight}px ${tabTop}px`,
            `${openingLeft}px 0`,
            ...(fill ? [fill.position] : []),
          ].join(', '),
          // The trailing column is a full-width layer parked at the opening's
          // far edge. It overshoots the bar and is clipped, which is cheaper
          // than measuring the bar to subtract from — and keeps every value
          // here a plain length.
          backgroundSize: [
            ...clippedColumns.map((column) => column.size),
            `${topRadius}px ${topRadius}px`,
            `${topRadius}px ${topRadius}px`,
            `${shoulderRadius}px ${shoulderRadius}px`,
            `${shoulderRadius}px ${shoulderRadius}px`,
            `${openingLeft}px 100%`,
            '100% 100%',
            `${shoulderRadius}px ${flankHeight}px`,
            `${shoulderRadius}px ${flankHeight}px`,
            `${openingWidth}px ${tabTop}px`,
            ...(fill ? [fill.size] : []),
          ].join(', '),
          backgroundRepeat: 'no-repeat',
        };
      })()
    : { backgroundImage: SOLID };

  return style;
}

export function TitlebarSurface({
  frameLeftOffset = 0,
  silhouetteFill,
}: {
  frameLeftOffset?: number;
  silhouetteFill?: string;
}) {
  const { topExtension } = usePageTabWorkSurfaceExtension();

  return (
    <div
      aria-hidden='true'
      data-editor-titlebar-surface=''
      className='pointer-events-none absolute inset-0'
      style={titlebarSurfaceLayers(
        topExtension,
        frameLeftOffset,
        silhouetteFill,
      )}
    />
  );
}
