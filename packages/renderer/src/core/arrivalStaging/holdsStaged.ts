import type { ArrivalStagingRead } from './types';

/**
 * Whether anything is off the canvas now — a landing in flight or a departing
 * subtree — so a reader must ask `isStaged` per node. False lets it skip that.
 */
export function holdsStaged(
  staging: ArrivalStagingRead | undefined,
): staging is ArrivalStagingRead {
  return (
    staging !== undefined &&
    (staging.stagedRoots().length > 0 ||
      (staging.departingRoots?.().length ?? 0) > 0)
  );
}
