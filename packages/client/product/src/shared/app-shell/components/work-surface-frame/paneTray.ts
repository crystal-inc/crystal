import type { CSSProperties } from 'react';

/**
 * The tray's colour: the container the canvas panes sit in. One token, shared
 * with the connected page tab, so the tab and the tray read as one surface.
 * Opaque in both themes — the tray paints OVER the canvas.
 */
export const PANE_TRAY_FILL = 'var(--app-split-tray-bg)';

interface TrayRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface PaneTrayGeometry {
  /** The tray's own size — the work surface it covers. */
  readonly width: number;
  readonly height: number;
  /**
   * The panes in tray-local coordinates, in any order. Columns share the
   * same outer top and bottom, and may contain vertically stacked panes.
   */
  readonly holes: readonly TrayRect[];
  /** Corner radius of each hole. */
  readonly radius: number;
}

/**
 * Paints the tray of the work surface: opaque everywhere EXCEPT the rounded
 * holes — the panes — through which the canvases show.
 *
 * The canvases sit on one full-window layer beneath the shell, so a pane
 * cannot get its rounded corners from a border radius: there is nothing of its
 * own to clip. It gets them the way the outer frame gets its corners, by
 * painting the surrounding colour over the canvas wherever the pane is not.
 *
 * Bands cover everything outside the holes' boxes — the margin above, below,
 * before the first column, between neighbours and after the last — and four
 * radial layers per hole fill its corners outside the arc, each centred on the
 * corner's inner point. Nothing overlaps a hole's interior.
 *
 * Background layers rather than a mask: identical in Chromium and WKWebView,
 * and pure, so the geometry reads back exactly in a test.
 */
export function paneTraySurfaceLayers({
  width,
  height,
  holes,
  radius,
}: PaneTrayGeometry): CSSProperties {
  const solid = `linear-gradient(${PANE_TRAY_FILL}, ${PANE_TRAY_FILL})`;
  const images: string[] = [];
  const positions: string[] = [];
  const sizes: string[] = [];
  const layer = (image: string, position: string, size: string) => {
    images.push(image);
    positions.push(position);
    sizes.push(size);
  };
  const ordered = [...holes].sort((a, b) => a.left - b.left || a.top - b.top);
  const first = ordered[0];
  if (!first) return { backgroundImage: solid };

  for (const hole of ordered) {
    const right = hole.left + hole.width - radius;
    const lower = hole.top + hole.height - radius;
    const corner = (centre: string, x: number, y: number) =>
      layer(
        `radial-gradient(circle at ${centre}, transparent ${radius}px, ${PANE_TRAY_FILL} ${radius}px)`,
        `${x}px ${y}px`,
        `${radius}px ${radius}px`,
      );
    corner('bottom right', hole.left, hole.top);
    corner('bottom left', right, hole.top);
    corner('top right', hole.left, lower);
    corner('top left', right, lower);
  }

  const top = first.top;
  const bottom = Math.max(...ordered.map((hole) => hole.top + hole.height));
  layer(solid, '0 0', `100% ${top}px`);
  layer(solid, `0 ${bottom}px`, `100% ${Math.max(0, height - bottom)}px`);
  let edge = 0;
  let previous: TrayRect | undefined;
  for (const hole of ordered) {
    if (previous?.left === hole.left) {
      const above = previous.top + previous.height;
      layer(
        solid,
        `${hole.left}px ${above}px`,
        `${hole.width}px ${Math.max(0, hole.top - above)}px`,
      );
    } else {
      layer(solid, `${edge}px 0`, `${Math.max(0, hole.left - edge)}px 100%`);
    }
    edge = hole.left + hole.width;
    previous = hole;
  }
  layer(solid, `${edge}px 0`, `${Math.max(0, width - edge)}px 100%`);

  return {
    backgroundImage: images.join(', '),
    backgroundPosition: positions.join(', '),
    backgroundSize: sizes.join(', '),
    backgroundRepeat: 'no-repeat',
  };
}
