import type { SelectionBehavior } from './types';

const BEHAVIOR: SelectionBehavior = Object.freeze({
  scopeBy: 'common-parent',
  rotationSnapDegrees: 15,
  orientationEpsilonDeg: 1e-9,
  marqueeHit: 'intersect',
});

/** The only way to read selection behaviour. Keep callers on this accessor so
 *  that changing a field stays a change in a single file. */
export function getSelectionBehavior(): SelectionBehavior {
  return BEHAVIOR;
}
