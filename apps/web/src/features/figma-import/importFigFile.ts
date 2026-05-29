/**
 * Parse a `.fig` archive and project it into a brand-new `WorkspaceDoc`.
 *
 * The returned doc is fully initialized and persisted (caller just needs to
 * navigate to its editor URL). Import is wrapped in a single labeled
 * transaction so undo reverts the whole operation as one step — though in
 * practice undo is rarely used on a freshly-imported workspace.
 */

import { WorkspaceDoc } from '@repo/workspace';
import { insertNodeForest } from '@repo/workspace/operations';
import type { BaseNode } from '@repo/engine/nodes';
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

  // One outer atomic spanning every canvas, so the whole multi-page import is
  // a single undo step. Each per-canvas `insertNodeForest` opens a reentrant
  // inner atomic whose writes flow into this outer label.
  await doc.atomic('Import Figma file', async () => {
    for (let i = 0; i < canvasNodes.length; i++) {
      const canvas = canvasNodes[i]!;
      const { nodes, rootIds } = convertFigmaTree(canvas.children, blobs, zipImages, componentLibrary);
      // The converter emits children-before-parents (a node is appended after
      // its subtree). `insertNodeForest` assumes parents-first, so walk the
      // tree breadth-first from the roots to reorder before handing it off.
      await insertNodeForest(doc, pageIds[i]!, orderParentsFirst(nodes, rootIds), {
        label: 'Import Figma file',
      });
    }
  });

  return { workspaceId, doc };
}
