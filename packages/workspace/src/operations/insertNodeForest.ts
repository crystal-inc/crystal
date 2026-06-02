/**
 * Insert a forest of already-built `BaseNode`s into a committed page as ONE
 * undo entry.
 *
 * The canonical "bulk import" insert step: open a single labeled
 * `doc.atomic(...)` so the whole forest collapses to one undo step, add every
 * node parents-before-children inside one `batchUpdate` (a single shadow
 * rebuild), then sweep each node through `maybeCleanupNode` to drop degenerate
 * nodes (zero-size geometry, empty text, …) that upstream extractors
 * occasionally emit.
 *
 * `nodes` MUST be in parents-before-children order — each node's parent
 * (`node.parentId`, or `opts.parentId` for roots) has to already exist in the
 * graph when `addNode` runs. Callers whose converter emits a different order
 * sort to parents-first before calling.
 *
 * Decoupled from where the forest comes from (network capture, a `.fig`
 * archive, paste, …): every bulk importer routes its insert step through here
 * so the atomic / batch / cleanup shape lives in exactly one place.
 */
import { maybeCleanupNode } from '@repo/engine/operations';
import type { BaseNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';

export interface InsertNodeForestOptions {
  /** Undo label for the single atomic this insert produces. */
  label: string;
  /** When set, root nodes (those with a null `parentId`) are parented here
   *  instead of at the document root. */
  parentId?: string;
}

export async function insertNodeForest(
  doc: WorkspaceDoc,
  pageId: string,
  nodes: readonly BaseNode[],
  opts: InsertNodeForestOptions,
): Promise<void> {
  const page = doc.getPage(pageId);
  if (!page) {
    throw new Error(`insertNodeForest: no page with id "${pageId}"`);
  }

  await doc.atomic(opts.label, () => {
    page.sceneGraph.batchUpdate(() => {
      for (const node of nodes) {
        page.sceneGraph.addNode(node, node.parentId ?? opts.parentId ?? null);
      }
      for (const node of nodes) {
        maybeCleanupNode(page.sceneGraph, node.id);
      }
    });
  });
}
