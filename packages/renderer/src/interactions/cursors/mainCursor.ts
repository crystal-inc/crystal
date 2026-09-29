import { MAIN_ARTWORK } from './cursorArtwork';
import { svgCursorValue } from './svgCursor';

export const MAIN_CURSOR = svgCursorValue(
  MAIN_ARTWORK.svg,
  MAIN_ARTWORK.hotspot,
  MAIN_ARTWORK.fallback,
);
