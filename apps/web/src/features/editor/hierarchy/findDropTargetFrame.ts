// apps/web/src/features/editor/hierarchy/findDropTargetFrame.ts
import { useSceneStore } from '@/store/scene';
import { findDropTargetFrame as engineFindDropTarget } from '@repo/engine/scene';
import { useFrameLockStore } from '@/store/frameLock';
import { DROP_OVERLAP_THRESHOLD } from '@repo/canvas-renderer/config';
import type { Bounds } from '@repo/engine/geometry';

export function findDropTargetFrame(
  draggedBounds: Bounds,
  excludeIds: Set<string>,
  lockedNodeId?: string,
): string | null {
  const graph = useSceneStore.getState().graph;
  const { isEscapeLocked } = useFrameLockStore.getState();
  return engineFindDropTarget(
    graph,
    draggedBounds,
    excludeIds,
    DROP_OVERLAP_THRESHOLD,
    isEscapeLocked,
    lockedNodeId,
  );
}
