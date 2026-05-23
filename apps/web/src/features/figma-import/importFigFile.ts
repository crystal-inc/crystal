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
import { parseFigFile, type FigmaNodeChange } from './parseFigFile';
import { buildTree } from './buildTree';
import { convertFigmaTree, buildComponentLibrary } from './convertNode';
import { parseFontWeight } from './convertText';
import { loadGoogleFont } from '@/features/editor/core/fonts/loadFont';

/**
 * Load every Google font the document actually uses (family + the weights that
 * appear), so PixiJS renders the imported text in the right typeface instead of
 * a fallback. The app otherwise only loads Inter on canvas mount.
 */
function loadDocumentFonts(nodeChanges: FigmaNodeChange[]): void {
  const byFamily = new Map<string, Set<number>>();
  for (const nc of nodeChanges) {
    if (nc.type !== 'TEXT') continue;
    const family = nc.fontName?.family;
    if (!family) continue;
    const weights = byFamily.get(family) ?? new Set<number>();
    weights.add(parseFontWeight(nc.fontName?.style));
    byFamily.set(family, weights);
  }
  for (const [family, weights] of byFamily) {
    loadGoogleFont(family, [...weights].sort((a, b) => a - b));
  }
}

export interface FigmaImportResult {
  workspaceId: string;
  /** Use the returned doc immediately, or discard it and let the editor
   *  bootstrap reload from persistence by navigating to `workspaceId`. */
  doc: WorkspaceDoc;
}

export async function importFigFile(file: File): Promise<FigmaImportResult> {
  const { nodeChanges, blobs, zipImages } = await parseFigFile(file);
  loadDocumentFonts(nodeChanges);
  const tree = buildTree(nodeChanges);

  // tree root is DOCUMENT, children are CANVAS (pages)
  const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');
  if (canvasNodes.length === 0) {
    throw new Error('No pages found in .fig file');
  }

  // Global component library across every canvas — lets a childless INSTANCE
  // on one page resolve + inline a component that lives on another (Figma keeps
  // shared components on a hidden "Internal Only" canvas).
  const componentLibrary = buildComponentLibrary(canvasNodes);

  const workspaceId = crypto.randomUUID();
  const workspaceName = file.name.replace(/\.fig$/i, '');

  const doc = await WorkspaceDoc.open({ workspaceId, workspaceName });

  // Create + name pages BEFORE the atomic action. Yjs delivers the
  // page-registry observer (which runs `bootstrapPage` → registers the page
  // in the internal cache that `getPage(id)` reads from) only after the
  // outermost transaction commits. Calling `doc.addPage(...)` inside the
  // outer `doc.atomic` would leave `doc.getPage(newId)` returning
  // undefined for every page after the first canvas.
  const firstPageId = doc.getPages()[0]!.id;
  const pageIds: string[] = [firstPageId];
  for (let i = 1; i < canvasNodes.length; i++) {
    const canvas = canvasNodes[i]!;
    pageIds.push(doc.addPage(canvas.node.name ?? `Page ${i + 1}`));
  }
  const firstCanvasName = canvasNodes[0]!.node.name;
  if (firstCanvasName) doc.renamePage(firstPageId, firstCanvasName);

  await doc.atomic('Import Figma file', () => {
    for (let i = 0; i < canvasNodes.length; i++) {
      const canvas = canvasNodes[i]!;
      const { nodes, rootIds } = convertFigmaTree(canvas.children, blobs, zipImages, componentLibrary);
      const page = doc.getPage(pageIds[i]!)!;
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
