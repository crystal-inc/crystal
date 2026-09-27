import type { Bounds, Point } from '../geometry/types';
import type { SnapAxis } from './types';

/** Contacts are intersections of an active guide with the moving box outline. */
export function getSnapContacts(
  bounds: Bounds,
  axis: SnapAxis,
  value: number,
): Point[] {
  const vertical = axis === 'x';
  const low = vertical ? bounds.y : bounds.x;
  const high = low + (vertical ? bounds.height : bounds.width);
  const point = (other: number): Point =>
    vertical ? { x: value, y: other } : { x: other, y: value };
  return low === high ? [point(low)] : [point(low), point(high)];
}
