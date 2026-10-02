import type { Point } from '@repo/engine/geometry';
import type { CornerPosition } from '../helpers/chromeHitTest';
import type { ChromeWorldBox } from '../../rendering/helpers/selectionGeometry';
import { ROTATE_ARTWORK, rotateArtworkSvg } from './cursorArtwork';
import { boxHorizontalAngleRad, cursorBoxCorners } from './cursorOrientation';
import { svgCursorValue } from './svgCursor';

/** The source arch faces up; each corner turns it toward the outside of its box. */
const CORNER_OFFSET_RAD: Record<CornerPosition, number> = {
  nw: -Math.PI / 4,
  ne: Math.PI / 4,
  se: (3 * Math.PI) / 4,
  sw: (-3 * Math.PI) / 4,
};

export function rotateCursorAngleRad(
  position: CornerPosition,
  corners: readonly [Point, Point, Point, Point],
): number {
  return boxHorizontalAngleRad(corners) + CORNER_OFFSET_RAD[position];
}

export const ROTATE_CURSOR_STEP_DEG = 5;
const STEPS = 360 / ROTATE_CURSOR_STEP_DEG;
const cache: (string | undefined)[] = new Array<string | undefined>(STEPS);

/** Unlike resize, the arch has an outside, so opposite directions stay distinct. */
export function rotateCursorValue(angleRad: number): string {
  const degrees = Number.isFinite(angleRad) ? (angleRad * 180) / Math.PI : 0;
  const folded = ((degrees % 360) + 360) % 360;
  const step = Math.round(folded / ROTATE_CURSOR_STEP_DEG) % STEPS;
  const cached = cache[step];
  if (cached !== undefined) return cached;

  const radians = (step * ROTATE_CURSOR_STEP_DEG * Math.PI) / 180;
  const value = svgCursorValue(
    rotateArtworkSvg(radians),
    ROTATE_ARTWORK.hotspot,
    ROTATE_ARTWORK.fallback,
  );
  cache[step] = value;
  return value;
}

export function rotateCursorAngleForWorldBox(
  position: CornerPosition,
  box: ChromeWorldBox,
  viewport: { x: number; y: number; scale: number },
): number {
  return rotateCursorAngleRad(position, cursorBoxCorners(box, viewport));
}

export function rotateCursorForWorldBox(
  position: CornerPosition,
  box: ChromeWorldBox,
  viewport: { x: number; y: number; scale: number },
): string {
  return rotateCursorValue(
    rotateCursorAngleForWorldBox(position, box, viewport),
  );
}
