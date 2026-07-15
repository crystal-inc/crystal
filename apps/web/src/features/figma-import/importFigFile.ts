/**
 * Parse a `.fig` archive into a brand-new workspace and return its `workspaceId`.
 *
 * The forest is persisted before this resolves; the caller just navigates to the
 * editor URL for that id (the editor opens the workspace from persistence — the
 * import's own doc handle is released by `createImportedWorkspace`). Import is
 * wrapped in a single labeled transaction so undo reverts the whole operation as
 * one step — though in practice undo is rarely used on a freshly-imported workspace.
 */

import { createImportedWorkspace, insertNodeForest } from '@repo/workspace/operations';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import type { BaseNode } from '@repo/engine/nodes';
import { parseFigFile } from './parseFigFile';
import { buildTree } from './buildTree';
import { convertFigmaTree, buildComponentLibrary } from './convertNode';
import { createWarningCollector, type ImportWarning } from './importWarnings';

// Document fonts (Roboto, Pacifico, …) are NOT loaded at import time —
// the parse step only produces a workspace doc on disk. When the user
// later opens that workspace (`PrimaryLayout` → `useBootstrapWorkspace`
// → `bootstrapDocumentFonts`), the boot scans the doc's text nodes and
// fans out parallel `ensureFontLoaded` calls. Same flow as any other
// workspace open.

/**
 * Reorder a converted node list parents-before-children.
 *
 * The converter appends each node AFTER its subtree (children-first), but
 * `insertNodeForest` needs every node's parent already present when `addNode`
 * runs. Walk the tree breadth-first from the roots: emit a node once its parent
 * is in, then queue its children. Nodes unreachable from `rootIds` (shouldn't
 * happen, but cheap to guard) are dropped — they'd have no live parent anyway.
 */
function orderParentsFirst(nodes: readonly BaseNode[], rootIds: readonly string[]): BaseNode[] {
  const byId = new Map<string, BaseNode>();
  for (const node of nodes) byId.set(node.id, node);

  const childrenByParent = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.parentId == null) continue;
    const siblings = childrenByParent.get(node.parentId) ?? [];
    siblings.push(node.id);
    childrenByParent.set(node.parentId, siblings);
  }

  const ordered: BaseNode[] = [];
  const seen = new Set<string>();
  const queue: string[] = [...rootIds];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    const node = byId.get(id);
    if (!node) continue;
    seen.add(id);
    ordered.push(node);
    for (const childId of childrenByParent.get(id) ?? []) queue.push(childId);
  }
  return ordered;
}

export interface FigmaImportResult {
  /** The new workspace to navigate to. The editor opens it from persistence —
   *  the import's own doc handle is already released (see `createImportedWorkspace`). */
  workspaceId: string;
  /** Client-side fidelity losses recorded during conversion (unsupported layer
   *  types, blend modes, effects, emoji paints, substituted fonts, …). Empty when
   *  the import was clean. The workspace picker surfaces these in an amber summary
   *  and gates navigation behind an explicit "Open workspace" click. */
  warnings: ImportWarning[];
}

export async function importFigFile(file: File): Promise<FigmaImportResult> {
  const { nodeChanges, blobs, zipImages } = await parseFigFile(file);
  const tree = buildTree(nodeChanges);
  const { warnings, push } = createWarningCollector();

  // tree root is DOCUMENT, children are CANVAS (pages)
  const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');
  if (canvasNodes.length === 0) {
    throw new Error('No pages found in .fig file');
  }

  // Global component library across every canvas — lets a childless INSTANCE
  // on one page resolve + inline a component that lives on another (Figma keeps
  // shared components on a hidden "Internal Only" canvas).
  const componentLibrary = buildComponentLibrary(canvasNodes);

  const workspaceName = file.name.replace(/\.fig$/i, '');

  // Open a fresh workspace and let the shared helper own its lifecycle (id +
  // pooled open + handle release). The multi-canvas page build + per-page insert
  // is the import-specific part, supplied as the populate callback.
  const { workspaceId } = await createImportedWorkspace({ workspaceName }, async (doc) => {
    // Create + name pages BEFORE the workspace action. Yjs delivers the
    // page-registry observer (which runs `bootstrapPage` → registers the page
    // in the internal cache that `getPage(id)` reads from) only after the
    // outermost transaction commits. Calling `doc.addPage(...)` inside the
    // import action would leave `doc.getPage(newId)` returning
    // undefined for every page after the first canvas.
    const firstPageId = doc.getPages()[0]!.id;
    const pageIds: string[] = [firstPageId];
    for (let i = 1; i < canvasNodes.length; i++) {
      const canvas = canvasNodes[i]!;
      pageIds.push(doc.addPage(canvas.node.name ?? `Page ${i + 1}`));
    }
    const firstCanvasName = canvasNodes[0]!.node.name;
    if (firstCanvasName) doc.renamePage(firstPageId, firstCanvasName);

    // One labeled workspace action spanning every canvas, so the whole
    // multi-page import is a single undo step. Each per-canvas
    // `insertNodeForest` inserts into that page's scene capability owned by the
    // action.
    await runWorkspaceAction(doc, 'Import Figma file', (mutation) => {
      for (let i = 0; i < canvasNodes.length; i++) {
        const canvas = canvasNodes[i]!;
        const { nodes, rootIds } = convertFigmaTree(canvas.children, blobs, zipImages, componentLibrary, push);
        // The converter emits children-before-parents (a node is appended after
        // its subtree). `insertNodeForest` assumes parents-first, so walk the
        // tree breadth-first from the roots to reorder before handing it off.
        insertNodeForest(mutation.scene(pageIds[i]!), orderParentsFirst(nodes, rootIds));
      }
    });
  });

  return { workspaceId, warnings };
}
