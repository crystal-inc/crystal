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
export interface ForestInsertSlices {
  /** Time one slice may write before it yields, in ms. */
  readonly budgetMs: number;
  /** Resolves when the host has had its turn (a frame, a task). */
  readonly yield: () => Promise<void>;
  /** The transaction one slice is written in; the open one by default. */
  readonly write?: (slice: () => void) => void;
}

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
  // A slice's nodes are published after its adds return (the batch's shadow
  // rebuild, the transaction's observers): learnt per node from the slices
  // before, and kept inside the budget with the adds. Before the first one
  // is measured, publishing a node is taken to cost what adding it did
  // (measured on a 3.6k-node web capture: within a factor of 1.5 of it).
  let commitMsPerNode = -1;
  while (next < kept.length) {
    const started = performance.now();
    let added = 0;
    let addsEnded = started;
    const known = commitMsPerNode >= 0;
    const slice = () =>
      scene.batchUpdate(() => {
        // At least one node per slice, so a slow node never stalls the loop.
        do {
          addForestNode(scene, kept[next++]!, parentId);
          added += 1;
        } while (
          next < kept.length &&
          (known
            ? performance.now() - started + added * commitMsPerNode
            : 2 * (performance.now() - started)) < slices.budgetMs
        );
        addsEnded = performance.now();
      });
    if (slices.write) slices.write(slice);
    else slice();
    const sample = Math.max(0, performance.now() - addsEnded) / added;
    commitMsPerNode =
      commitMsPerNode < 0 ? sample : commitMsPerNode * 0.5 + sample * 0.5;
    if (next < kept.length) await slices.yield();
  }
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
