/**
 * Insert a converted web-import tree into an existing workspace page.
 *
 * Delegates the insert step to the shared `insertNodeForest` op so the
 * atomic / batch / cleanup shape lives in one place (`@repo/workspace`).
 * `result.nodes` is already in parents-before-children order with each node's
 * `parentId` set (null for the tree root), which is exactly what the op
 * assumes.
 *
 * Decoupled from where the import comes from (network capture, paste, …) and
 * from new-workspace orchestration — `importWebPage` composes this with a fresh
 * `WorkspaceDoc`, but a future "import into the current page" flow reuses it
 * unchanged.
 */
import type { WorkspaceDoc } from '@repo/workspace';
import { insertNodeForest } from '@repo/workspace/operations';
import type { ConvertResult } from '@/features/web-import/convert';

export interface WebImportTarget {
  doc: WorkspaceDoc;
  pageId: string;
  /** When set, root nodes (those with a null `parentId`) are parented here
   *  instead of at the document root. */
  parentId?: string;
}

export async function addWebImportToTarget(
  result: ConvertResult,
  target: WebImportTarget,
): Promise<void> {
  const { doc, pageId, parentId } = target;
  await insertNodeForest(doc, pageId, result.nodes, { label: 'Import web page', parentId });
}
