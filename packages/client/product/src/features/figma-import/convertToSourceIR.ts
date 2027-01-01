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
import { figImageSources } from './convertImage';
import { convertCanvases } from './convertNode';
import { childrenByParent } from './establishImportedComponentIdentity';
import { createWarningCollector } from './importWarnings';

/**
 * Reorder a converted node list parents-before-children.
 *
 * `convertCanvases` appends each node AFTER its subtree (children-first), but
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
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = childrenByParent(nodes);
  const ordered = rootIds.flatMap((id) => byId.get(id) ?? []);
  for (const node of ordered)
    for (const child of children.get(node.id) ?? []) ordered.push(child);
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
  const images = figImageSources(zipImages, blobs, (bytes) => {
    const hash = computeImageHash(bytes);
    // A stored ZIP entry can be a view into the entire input archive.
    // Only the image itself may travel back to the editor.
    if (!assets.has(hash)) assets.set(hash, bytes.slice());
    return hash;
  });

  const canvases = canvasNodes.flatMap((canvas, index) => {
    const internal = canvas.node.internalOnly === true;
    // Figma's internal canvas: its components go to the library page; the rest is its own bookkeeping.
    const children = internal
      ? canvas.children.filter((child) => LIBRARY_ROOT_TYPES.has(child.type))
      : canvas.children;
    // Slot content is imported with the instance it belongs to.
    if (
      internal &&
      canvas.children.some(
        (child) =>
          !LIBRARY_ROOT_TYPES.has(child.type) && !child.node.isSlotContent,
      )
    )
      push('Import', INTERNAL_CANVAS_SKIPPED);
    if (internal && children.length === 0) return [];
    const name = canvas.node.name || `Page ${index + 1}`;
    return [{ name, internal, children }];
  });

  const converted = convertCanvases(
    canvases.map(({ children }) => children),
    blobs,
    componentLibrary,
    images,
    push,
  );
  const pages = canvases.map(({ name, internal }, index): SourceImportPage => {
    const { nodes: unordered, rootIds } = converted[index]!;
    const nodes = orderParentsFirst(unordered, rootIds);
    const imageNodeAssets = new Map<string, string>();
    for (const node of nodes) {
      const key = node.components.image?.src;
      if (key && assets.has(key)) imageNodeAssets.set(node.id, key);
    }
    return {
      meta: { name, ...(internal ? { role: 'library' as const } : {}) },
      nodes,
      rootIds,
      imageNodeAssets,
    };
  });

  return { pages, assets, warnings };
}
