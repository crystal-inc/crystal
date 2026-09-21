/**
 * Insert a forest of already-built `BaseNode`s into a scene as ONE batch.
 *
 * The canonical "bulk import" insert step: add every node
 * parents-before-children inside one `batchUpdate` (a single shadow rebuild),
 * then sweep each node through `maybeCleanupNode` to drop degenerate nodes
 * (zero-size geometry, empty text, …) that upstream extractors occasionally
 * emit.
 *
 * The caller owns the labeled action: this runs inside a
 * `WorkspaceMutationContext.scene(pageId)` capability opened by
 * `WorkspaceActionRunner`, so the whole import commits as ONE undo step (a
 * multi-page import wraps every per-page insert in a single action). This
 * helper never opens its own document action — the mutation boundary lives with
 * the runner, not here.
 *
 * `nodes` MUST be in parents-before-children order — each node's parent
 * (`node.parentId`, or `parentId` for roots) has to already exist in the graph
 * when `addNode` runs. Callers whose converter emits a different order sort to
 * parents-first before calling.
 *
 * Decoupled from where the forest comes from (network capture, a `.fig`
 * archive, paste, …): every bulk importer routes its insert step through here
 * so the batch / cleanup shape lives in exactly one place.
 */
import { maybeCleanupNode, shouldCleanupNode } from '@repo/engine/operations';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

export function insertNodeForest(
  scene: SceneGraphLike,
  nodes: readonly BaseNode[],
  parentId?: string,
): void {
  const cleanupCandidates = nodes.filter(shouldCleanupNode);
  scene.batchUpdate(() => {
    for (const node of nodes) {
      scene.addNode(node, node.parentId ?? parentId ?? null);
    }
    for (const node of cleanupCandidates) {
      maybeCleanupNode(scene, node.id);
    }
  });
}
