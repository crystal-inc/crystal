import { screenDistanceToWorld } from '../geometry/coordinates';
import type { ViewportState } from '../geometry/types';
import { SNAP_THRESHOLD } from './constants';

/** Shared object-snap reach, rounded up to a whole canvas pixel at this zoom. */
export function getObjectSnapThreshold(viewport: ViewportState): number {
  return Math.ceil(screenDistanceToWorld(SNAP_THRESHOLD, viewport));
}
