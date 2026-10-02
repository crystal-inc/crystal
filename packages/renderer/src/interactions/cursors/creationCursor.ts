import { CREATION_ARTWORK } from './cursorArtwork';
import { svgCursorValue } from './svgCursor';

export const CREATION_CURSOR = svgCursorValue(
  CREATION_ARTWORK.svg,
  CREATION_ARTWORK.hotspot,
  CREATION_ARTWORK.fallback,
);
