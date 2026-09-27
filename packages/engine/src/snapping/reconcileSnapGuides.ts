import type { Bounds } from '../geometry/types';
import { createSnapContactCollector } from './createSnapContactCollector';
import { getSnapPoints } from './getSnapPoints';
import { SNAP_RELATION_EPSILON } from './collectSnapRelations';
import type { SnapLine } from './types';

/** Revalidate a gesture's selected relations after precision/minimum-size constraints. */
export function reconcileSnapGuides(
  bounds: Bounds,
  guides: readonly SnapLine[],
): SnapLine[] {
  const points = getSnapPoints(bounds);
  const contactsFor = createSnapContactCollector(bounds);
  return guides
    .filter((line) =>
      (line.axis === 'x'
        ? [points.left, points.right, points.centerX]
        : [points.top, points.bottom, points.centerY]
      ).some((value) => Math.abs(value - line.value) <= SNAP_RELATION_EPSILON),
    )
    .map((line) => ({
      ...line,
      contacts: contactsFor(line.axis, line.value),
      from: Math.min(line.from, line.axis === 'x' ? bounds.y : bounds.x),
      to: Math.max(
        line.to,
        line.axis === 'x' ? bounds.y + bounds.height : bounds.x + bounds.width,
      ),
    }));
}
