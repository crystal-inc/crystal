import { mapAffineVector, rotationAffine } from '@repo/engine/geometry';
import creationSvg from './assets/creation.svg?raw';
import duplicateSvg from './assets/duplicate.svg?raw';
import endpointSvg from './assets/endpoint.svg?raw';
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

export const ENDPOINT_ARTWORK = {
  svg: endpointSvg,
  hotspot: RESIZE_ARTWORK_HOTSPOT,
  fallback: 'move',
} as const;

function rotatingArtwork(
  svg: string,
  center: { x: number; y: number },
): (angleRad: number) => string {
  const artworkGroup = '<g id="cursor-artwork">';
  const shadow = /<feDropShadow dx="(-?[\d.]+)" dy="(-?[\d.]+)"/.exec(svg);
  if (!svg.includes(artworkGroup) || !shadow) {
    throw new Error('Cursor SVG needs an artwork group and a shadow offset');
  }
  const shadowOffset = { x: Number(shadow[1]), y: Number(shadow[2]) };
  return (angleRad) => {
    const angleDeg = Number(((angleRad * 180) / Math.PI).toFixed(4));
    // AppKit distorts SVG filters inside a rotated group. Keep the filter
    // outside and turn its offset explicitly, preserving the original shadow.
    const offset = mapAffineVector(rotationAffine(angleDeg), shadowOffset);
    return svg
      .replace(
        artworkGroup,
        `<g id="cursor-artwork" transform="rotate(${angleDeg} ${center.x} ${center.y})">`,
      )
      .replace(
        shadow[0],
        `<feDropShadow dx="${Number(offset.x.toFixed(4))}" dy="${Number(offset.y.toFixed(4))}"`,
      );
  };
}

export const resizeArtworkSvg = rotatingArtwork(resizeSvg, { x: 20, y: 20 });
export const rotateArtworkSvg = rotatingArtwork(rotateSvg, {
  x: 276.5,
  y: 80.5,
});
