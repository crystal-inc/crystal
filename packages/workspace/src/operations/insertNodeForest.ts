/**
 * Insert a forest of already-built `BaseNode`s into a scene as ONE batch.
 *
 * The canonical "bulk import" insert step: add every node
 * parents-before-children inside one `batchUpdate` (a single shadow rebuild),
 * leaving out degenerate leaves (zero-size geometry, empty text, …) that
 * upstream extractors occasionally emit.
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
import { shouldCleanupNode } from '@repo/engine/operations';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { writeInSlices, type WriteSlices } from './writeInSlices';

export function insertNodeForest(
  scene: SceneGraphLike,
  nodes: readonly BaseNode[],
  parentId?: string,
): void {
  const kept = keptNodes(nodes);
  scene.batchUpdate(() => {
    for (const node of kept) addForestNode(scene, node, parentId);
  });
}

/** How a long forest write gives the thread back between its slices. */
export type ForestInsertSlices = WriteSlices;

/**
 * The same forest written in slices, each under `budgetMs`, yielding between
 * them. Called inside one document action, it stays one undo step and one
 * outbound update; the result equals `insertNodeForest`.
 */
export async function insertNodeForestInSlices(
  scene: SceneGraphLike,
  nodes: readonly BaseNode[],
  slices: ForestInsertSlices,
  parentId?: string,
): Promise<void> {
  const kept = keptNodes(nodes);
  let next = 0;
  if (kept.length === 0) return;
  // A parent deleted between slices takes its descendants with it, not orphans.
  const forest = new Set(kept.map((node) => node.id));
  const gone = new Set<string>();
  await writeInSlices(slices, (more) => {
    const present = new Set<string>();
    const lands = (node: BaseNode): boolean => {
      const parent = node.parentId;
      if (parent === null || !forest.has(parent) || present.has(parent))
        return true;
      if (gone.has(parent) || scene.getNode(parent) === undefined) return false;
      present.add(parent);
      return true;
    };
    scene.batchUpdate(() => {
      // At least one node per slice, so a slow node never stalls the loop.
      do {
        const node = kept[next++]!;
        if (lands(node)) {
          addForestNode(scene, node, parentId);
          present.add(node.id);
        } else gone.add(node.id);
      } while (more() && next < kept.length);
    });
    return next < kept.length;
  });
}

/**
 * Degenerate leaves (zero-size geometry, empty text, …) are dropped before
 * they are written, by the same rule `maybeCleanupNode` applies: only a node
 * with no children in the forest goes, so a container keeps its content.
 */
function keptNodes(nodes: readonly BaseNode[]): BaseNode[] {
  const parents = new Set<string>();
  for (const node of nodes) if (node.parentId) parents.add(node.parentId);
  return nodes.filter(
    (node) => parents.has(node.id) || !shouldCleanupNode(node),
  );
}

function addForestNode(
  scene: SceneGraphLike,
  node: BaseNode,
  parentId: string | undefined,
): void {
  scene.addNode(node, node.parentId ?? parentId ?? null, undefined, {
    preserveFractionalTransform: true,
  });
}
