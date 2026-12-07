import type { SceneGraphLike } from '@repo/engine/scene';
import type { ArrivalStagingRead } from './types';

/**
 * Whether a placement decided earlier may still write into `parentId` once its
 * commit is admitted: the page root, or a container that exists and is on the
 * canvas. A departing parent is being removed, so a node placed in it goes too.
 */
export function isLiveDestination(
  graph: Pick<SceneGraphLike, 'getNode'>,
  staging: Pick<ArrivalStagingRead, 'isStaged'> | undefined,
  parentId: string | null,
): boolean {
  return (
    parentId === null ||
    (graph.getNode(parentId) !== undefined && !staging?.isStaged(parentId))
  );
}
