/**
 * Resize cursor selection and angle cache. The drawing itself lives in
 * cursorArtwork, alongside the creation and rotation artwork.
 */
import {
  RESIZE_ARTWORK_HOTSPOT,
  RESIZE_CURSOR_BOX_PX,
  resizeArtworkSvg,
} from './cursorArtwork';
import { svgCursorValue } from './svgCursor';

export { RESIZE_CURSOR_BOX_PX };

/** 5° steps cap the cache at 36 values while keeping the drawing fluid. */
export const RESIZE_CURSOR_STEP_DEG = 5;
const STEPS = 180 / RESIZE_CURSOR_STEP_DEG;
const KEYWORD_BY_OCTANT = [
  'ew-resize',
  'nwse-resize',
  'ns-resize',
  'nesw-resize',
] as const;

function foldDegrees(angleRad: number): number {
  if (!Number.isFinite(angleRad)) return 0;
  const deg = (angleRad * 180) / Math.PI;
  return ((deg % 180) + 180) % 180;
}

/** The platform cursor whose axis lies nearest the requested angle. */
export function resizeCursorKeyword(angleRad: number): string {
  return KEYWORD_BY_OCTANT[Math.round(foldDegrees(angleRad) / 45) % 4]!;
}

const cache: (string | undefined)[] = new Array<string | undefined>(STEPS);

/** Cached CSS cursor for a resize axis. Opposite directions share one glyph. */
export function resizeCursorValue(angleRad: number): string {
  const step =
    Math.round(foldDegrees(angleRad) / RESIZE_CURSOR_STEP_DEG) % STEPS;
  const cached = cache[step];
  if (cached !== undefined) return cached;

  const rad = (step * RESIZE_CURSOR_STEP_DEG * Math.PI) / 180;
  const value = svgCursorValue(
    resizeArtworkSvg(rad),
    RESIZE_ARTWORK_HOTSPOT,
    resizeCursorKeyword(rad),
  );
  cache[step] = value;
  return value;
}
