/**
 * Parse a `.fig` archive and project it into a brand-new `WorkspaceDoc`.
 *
 * The returned doc is fully initialized and persisted (caller just needs to
 * navigate to its editor URL). Import is wrapped in a single labeled
 * transaction so undo reverts the whole operation as one step — though in
 * practice undo is rarely used on a freshly-imported workspace.
 */

import { WorkspaceDoc } from '@repo/workspace';
import type { BaseNode } from '@repo/engine/nodes';
import { maybeCleanupNode } from '@repo/engine/operations';
import { parseFigFile } from './parseFigFile';
import { buildTree } from './buildTree';
import { convertFigmaTree } from './convertNode';

export interface FigmaImportResult {
  workspaceId: string;
  /** Use the returned doc immediately, or discard it and let the editor
   *  bootstrap reload from persistence by navigating to `workspaceId`. */
  doc: WorkspaceDoc;
}

export async function importFigFile(file: File): Promise<FigmaImportResult> {
  const { nodeChanges, blobs, zipImages } = await parseFigFile(file);
  const tree = buildTree(nodeChanges);

  // tree root is DOCUMENT, children are CANVAS (pages)
  const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');
  if (canvasNodes.length === 0) {
    throw new Error('No pages found in .fig file');
  }

  const workspaceId = crypto.randomUUID();
  const workspaceName = file.name.replace(/\.fig$/i, '');

  const doc = await WorkspaceDoc.open({ workspaceId, workspaceName });

  await doc.atomic('Import Figma file', () => {
    // The doc bootstraps with a default "Page 1". Repurpose it for the first
    // canvas, and add further pages for the rest.
    const existingPages = doc.getPages();
    const firstPageId = existingPages[0]!.id;

    for (let i = 0; i < canvasNodes.length; i++) {
      const canvas = canvasNodes[i]!;
      const { nodes, rootIds } = convertFigmaTree(canvas.children, blobs, zipImages);

      const pageId =
        i === 0
          ? firstPageId
          : doc.addPage(canvas.node.name ?? `Page ${i + 1}`);

      if (i === 0 && canvas.node.name) {
        doc.renamePage(pageId, canvas.node.name);
      }

      const page = doc.getPage(pageId)!;
      page.sceneGraph.batchUpdate(() => {
        // Insert nodes in dependency-respecting order: parents before
        // children. `convertFigmaTree` already returns them in this order;
        // we just need to ensure every node has a parent that exists.
        const existingIds = new Set<string>(rootIds);
        const byId = new Map<string, BaseNode>();
        for (const node of nodes) byId.set(node.id, node);

        // Walk the tree breadth-first: add a node once its parent is in.
        const queue: string[] = [...rootIds];
        while (queue.length > 0) {
          const id = queue.shift()!;
          const node = byId.get(id);
          if (!node) continue;
          page.sceneGraph.addNode(node, node.parentId ?? null);
          existingIds.add(id);
          // Queue children
          for (const other of nodes) {
            if (other.parentId === id && !existingIds.has(other.id)) {
              queue.push(other.id);
            }
          }
        }

        // Drop any imported node that satisfies maybeCleanupNode (zero-size
        // geometry, empty text frame, etc.). Upstream tools occasionally emit
        // degenerate nodes; cleaning them up here keeps the workspace free of
        // ghosts the user can't see or interact with.
        for (const node of nodes) {
          maybeCleanupNode(page.sceneGraph, node.id);
        }
      });
    }
  });

  return { workspaceId, doc };
}
