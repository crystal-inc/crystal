import type { Point } from '@repo/engine/geometry';
import {
  rotatedScreenCorners,
  screenBoxFromWorld,
  type ChromeWorldBox,
} from '../../rendering/helpers/selectionGeometry';

export type CursorBoxCorners = readonly [Point, Point, Point, Point];

/** The same projected box supplies both resize and rotate cursor directions. */
export function cursorBoxCorners(
  box: ChromeWorldBox,
  viewport: { x: number; y: number; scale: number },
): CursorBoxCorners {
  return rotatedScreenCorners(screenBoxFromWorld(box, viewport));
}

export function boxHorizontalAngleRad(corners: CursorBoxCorners): number {
  const [nw, ne] = corners;
  return Math.atan2(ne.y - nw.y, ne.x - nw.x);
}
