import creationSvg from './assets/creation.svg?raw';
import duplicateSvg from './assets/duplicate.svg?raw';
import mainSvg from './assets/main.svg?raw';
import resizeSvg from './assets/resize.svg?raw';
import rotateSvg from './assets/rotate.svg?raw';

/** Cursor dimensions and hotspots are screen pixels, independent of canvas zoom. */
export const MAIN_ARTWORK = {
  svg: mainSvg,
  hotspot: { x: 3, y: 3 },
  fallback: 'default',
} as const;

export const DUPLICATE_ARTWORK = {
  svg: duplicateSvg,
  hotspot: MAIN_ARTWORK.hotspot,
  fallback: MAIN_ARTWORK.fallback,
} as const;

export const CREATION_ARTWORK = {
  svg: creationSvg,
  hotspot: { x: 9, y: 9 },
  fallback: 'crosshair',
} as const;

export const ROTATE_ARTWORK = {
  svg: rotateSvg,
  hotspot: { x: 14, y: 14 },
  fallback: 'alias',
} as const;

export const RESIZE_CURSOR_BOX_PX = 22;
export const RESIZE_ARTWORK_HOTSPOT = { x: 11, y: 11 } as const;
function rotatingArtwork(
  svg: string,
  center: { x: number; y: number },
): (angleRad: number) => string {
  const rootOpenEnd = svg.indexOf('>');
  const rootCloseStart = svg.lastIndexOf('</svg>');
  if (
    !svg.trimStart().startsWith('<svg') ||
    rootOpenEnd < 0 ||
    rootCloseStart <= rootOpenEnd
  ) {
    throw new Error('Invalid cursor SVG');
  }
  const open = svg.slice(0, rootOpenEnd + 1);
  const body = svg.slice(rootOpenEnd + 1, rootCloseStart);
  const close = svg.slice(rootCloseStart);
  return (angleRad) => {
    const angleDeg = Number(((angleRad * 180) / Math.PI).toFixed(4));
    return `${open}<g transform="rotate(${angleDeg} ${center.x} ${center.y})">${body}</g>${close}`;
  };
}

export const resizeArtworkSvg = rotatingArtwork(resizeSvg, { x: 20, y: 20 });
export const rotateArtworkSvg = rotatingArtwork(rotateSvg, {
  x: 276.5,
  y: 80.5,
});
