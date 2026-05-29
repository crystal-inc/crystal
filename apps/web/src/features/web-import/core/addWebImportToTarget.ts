/**
 * Insert a converted web-import tree into an existing workspace page.
 *
 * Mirrors the existing import flow's insert step: a single labeled
 * `doc.atomic(...)` so the whole insert collapses to ONE undo entry, the
 * parents-before-children add loop, and the per-node `maybeCleanupNode` sweep
 * that drops degenerate nodes (zero-size geometry, empty text, etc.) upstream
 * tools occasionally emit.
 *
 * Decoupled from where the import comes from (network capture, paste, …) and
 * from new-workspace orchestration — `importWebPage` composes this with a fresh
 * `WorkspaceDoc`, but a future "import into the current page" flow reuses it
 * unchanged.
 */
import type { WorkspaceDoc } from '@repo/workspace';
import { maybeCleanupNode } from '@repo/engine/operations';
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
  const page = doc.getPage(pageId);
  if (!page) {
    throw new Error(`addWebImportToTarget: no page with id "${pageId}"`);
  }

  await doc.atomic('Import web page', () => {
    page.sceneGraph.batchUpdate(() => {
      // `result.nodes` is already in parents-before-children order, with each
      // node's `parentId` set (null for the tree root). Root nodes are
      // re-homed under `parentId` when the caller supplied one.
      for (const node of result.nodes) {
        page.sceneGraph.addNode(node, node.parentId ?? parentId ?? null);
      }

      // Drop any degenerate node the converter produced.
      for (const node of result.nodes) {
        maybeCleanupNode(page.sceneGraph, node.id);
      }
    });
  });
}
