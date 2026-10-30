import { ENDPOINT_ARTWORK } from './cursorArtwork';
import { svgCursorValue } from './svgCursor';

/** Free movement of one endpoint; its center is the grab point. */
export const ENDPOINT_CURSOR = svgCursorValue(
  ENDPOINT_ARTWORK.svg,
  ENDPOINT_ARTWORK.hotspot,
  ENDPOINT_ARTWORK.fallback,
);
