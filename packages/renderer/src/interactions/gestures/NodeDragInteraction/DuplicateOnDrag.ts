import {
  prepareDuplicateNodes,
  type PreparedDuplicateNodes,
} from '@repo/engine/operations';
import {
  indexAfter,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import { nodeSceneTargets } from '../../../selection/projectSceneSelection';

export interface StagedDragDuplicate {
  readonly prepared: PreparedDuplicateNodes;
  readonly sourceNodeIds: readonly string[];
  readonly rootIds: readonly string[];
  readonly primaryId: string;
  readonly overlay: OwnedLocalScene;
}

/**
 * Prepare multi-selection Alt-drag copies and project them into LocalScene.
 * The document graph stays untouched until NodeDrag's terminal action adds the
 * prepared nodes together with their final move/reparent/reorder.
 */
export function duplicateAllForDrag(
  context: SharedEngineContext,
  nodeIds: string[],
  primaryId: string,
): StagedDragDuplicate | null {
  const prepared = prepareDuplicateNodes(context.state.getGraph(), nodeIds);
  const rootIds = prepared.newIds.filter((id): id is string => id !== null);
  if (rootIds.length === 0) return null;

  const overlay = context.localScene.forOwner(Symbol('alt-drag-duplicate'));
  const lastIndexByParent = new Map<string | null, string | null>();
  overlay.batch(() => {
    for (const node of prepared.nodes) {
      const parentId = node.parentId;
      let previousIndex = lastIndexByParent.get(parentId);
      if (previousIndex === undefined) {
        const siblings = context.localScene.getEffectiveChildEntries(parentId);
        previousIndex = siblings.at(-1)?.index ?? null;
      }
      const index = indexAfter(previousIndex);
      lastIndexByParent.set(parentId, index);
      overlay.addGhost(node, parentId, index);
    }
  });

  context.state.select(nodeSceneTargets(rootIds));

  const primaryIndex = nodeIds.indexOf(primaryId);
  const stagedPrimaryId =
    (primaryIndex >= 0 ? prepared.newIds[primaryIndex] : null) ?? rootIds[0]!;
  return {
    prepared,
    sourceNodeIds: [...nodeIds],
    rootIds,
    primaryId: stagedPrimaryId,
    overlay,
  };
}
