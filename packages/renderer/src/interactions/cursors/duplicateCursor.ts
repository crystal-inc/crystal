import { DUPLICATE_ARTWORK } from './cursorArtwork';
import { svgCursorValue } from './svgCursor';

export const DUPLICATE_CURSOR = svgCursorValue(
  DUPLICATE_ARTWORK.svg,
  DUPLICATE_ARTWORK.hotspot,
  DUPLICATE_ARTWORK.fallback,
);
