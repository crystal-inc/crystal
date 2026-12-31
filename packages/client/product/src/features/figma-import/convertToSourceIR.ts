/**
 * Lower Figma canvases into parent-first pages. The image registry receives
 * exact source bytes once. Nodes and text paints carry the same content keys
 * that finalizeSourceImport would otherwise derive from inline data URLs.
 */
import type { SourceImportIR, SourceImportPage } from '@repo/engine/import';
import { computeImageHash } from '@repo/shared';
import type { BaseNode } from '@repo/engine/nodes';
import type { FigmaTreeNode } from './buildTree';
import type { FigImages, FigmaBlob } from './parseFigFile';
import { convertFigmaTree, figImageSources } from './convertNode';
import { createWarningCollector } from './importWarnings';

/**
 * Reorder a converted node list parents-before-children.
 *
 * `convertFigmaTree` appends each node AFTER its subtree (children-first), but
 * the IR's parents-first invariant (and `insertNodeForest`, which finalize runs)
 * needs every node's parent already present. Walk the tree breadth-first from
 * the roots: emit a node once its parent is in, then queue its children. Nodes
 * unreachable from `rootIds` (shouldn't happen, but cheap to guard) are dropped:
 * they'd have no live parent anyway.
 */
function orderParentsFirst(
  nodes: readonly BaseNode[],
  rootIds: readonly string[],
): BaseNode[] {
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

/** What a library page keeps of Figma's internal canvas. */
const LIBRARY_ROOT_TYPES = new Set(['SYMBOL', 'COMPONENT', 'COMPONENT_SET']);
const INTERNAL_CANVAS_SKIPPED =
  'Figma internal canvas content without components was not imported';

export function convertFigmaTreeToSourceIR(
  canvasNodes: readonly FigmaTreeNode[],
  blobs: FigmaBlob[],
  zipImages: FigImages,
  componentLibrary: Map<string, FigmaTreeNode>,
): SourceImportIR {
  const { warnings, push } = createWarningCollector();
  const assets = new Map<string, Uint8Array>();
  const pages: SourceImportPage[] = [];
  const images = figImageSources(zipImages, blobs, (bytes) => {
    const hash = computeImageHash(bytes);
    // A stored ZIP entry can be a view into the entire input archive.
    // Only the image itself may travel back to the editor.
    if (!assets.has(hash)) assets.set(hash, bytes.slice());
    return hash;
  });

  canvasNodes.forEach((canvasNode, i) => {
    const internal = canvasNode.node.internalOnly === true;
    // Figma's internal canvas: its components go to the library page; the rest is its own bookkeeping.
    const children = internal
      ? canvasNode.children.filter((child) =>
          LIBRARY_ROOT_TYPES.has(child.type),
        )
      : canvasNode.children;
    // Slot content is imported with the instance it belongs to.
    if (
      internal &&
      canvasNode.children.some(
        (child) =>
          !LIBRARY_ROOT_TYPES.has(child.type) && !child.node.isSlotContent,
      )
    )
      push('Import', INTERNAL_CANVAS_SKIPPED);
    if (internal && children.length === 0) return;
    const { nodes: converted, rootIds } = convertFigmaTree(
      children,
      blobs,
      zipImages,
      componentLibrary,
      push,
      images,
    );
    const nodes = orderParentsFirst(converted, rootIds);
    const imageNodeAssets = new Map<string, string>();
    for (const node of nodes) {
      const key = node.components.image?.src;
      if (key && assets.has(key)) imageNodeAssets.set(node.id, key);
    }

    pages.push({
      meta: {
        name: canvasNode.node.name || `Page ${i + 1}`,
        ...(internal ? { role: 'library' as const } : {}),
      },
      nodes,
      rootIds,
      imageNodeAssets,
    });
  });

  return { pages, assets, warnings };
}
