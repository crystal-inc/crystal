import type { Bounds } from '../geometry/types';
import { createSnapContactCollector } from './createSnapContactCollector';
import { getSnapPoints } from './getSnapPoints';
import { SNAP_RELATION_EPSILON } from './collectSnapRelations';
import type { SnapAxis, SnapLine } from './types';

/**
 * How far, per world axis, the gesture's write moved the box away from the
 * snapped geometry its guides were decided on: the whole-pixel rounding of a
 * position (`roundTransform`) leaves a centre on a target of the other width
 * parity half a pixel short, and the box is still snapped as far as a
 * whole-pixel write can snap it.
 */
export type SnapWriteError = Readonly<Record<SnapAxis, number>>;

/**
 * Revalidate a gesture's selected relations against what it actually writes.
 *
 * A guide stays exactly when its relation still holds within `writeError` on
 * its axis (plus float noise): a guide is shown iff the box snapped, modulo the
 * write's own rounding. Omit `writeError` where the bounds are the exact
 * snapped geometry; any other change that moved the box (a minimum size, a
 * clamp) is not rounding and drops the guide.
 */
export function reconcileSnapGuides(
  bounds: Bounds,
  guides: readonly SnapLine[],
  writeError?: SnapWriteError,
): SnapLine[] {
  const points = getSnapPoints(bounds);
  const contactsFor = createSnapContactCollector(bounds);
  return guides
    .filter((line) => {
      const tolerance =
        SNAP_RELATION_EPSILON + Math.abs(writeError?.[line.axis] ?? 0);
      return (
        line.axis === 'x'
          ? [points.left, points.right, points.centerX]
          : [points.top, points.bottom, points.centerY]
      ).some((value) => Math.abs(value - line.value) <= tolerance);
    })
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

/**
 * What writing `exact` as `written` moved its edges by, per axis: the
 * `writeError` to reconcile `written`'s guides with. Fold several boxes
 * through `previous`.
 */
export function measureSnapWriteError(
  exact: Bounds,
  written: Bounds,
  previous: SnapWriteError = { x: 0, y: 0 },
): SnapWriteError {
  return {
    x: Math.max(
      previous.x,
      Math.abs(written.x - exact.x),
      Math.abs(written.x + written.width - exact.x - exact.width),
    ),
    y: Math.max(
      previous.y,
      Math.abs(written.y - exact.y),
      Math.abs(written.y + written.height - exact.y - exact.height),
    ),
  };
}
