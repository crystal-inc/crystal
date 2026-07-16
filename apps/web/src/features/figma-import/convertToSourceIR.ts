/**
 * Lower a parsed `.fig` document (its CANVAS tree nodes) into the shared,
 * off-document `SourceImportIR` (`@repo/engine/import`) that
 * `finalizeSourceImport` (`@repo/workspace`) commits into a workspace.
 *
 * This is the figma sibling of web-import's `convertWebLayersToSourceIR`:
 * `convertFigmaTree` already produces engine `BaseNode[]` per canvas — the IR
 * adds exactly the three things every importer converges on:
 *
 *   1. **Multi-page grouping.** Each figma CANVAS becomes one IR `page`, named
 *      after the canvas (falling back to `Page N`). `finalizeSourceImport` maps
 *      IR pages to doc pages positionally — reusing the fresh workspace's seeded
 *      default page and allocating surplus.
 *   2. **Content-addressed assets.** Each converted image NODE's inline data-URL
 *      (`ImageComponent.src`, built by `resolveImageSrc`) is decoded to bytes,
 *      content-hashed with the SAME digest the doc image registry's other
 *      callers use (`computeImageHash`), and stored ONCE in `ir.assets`
 *      (`hash → bytes`); the node is recorded in the page's `imageNodeAssets`
 *      (`nodeId → hash`). Byte-identical images — across nodes or across canvases
 *      — collapse to one asset entry (the shared `Map` keys on the hash), so
 *      dedup is free. The node KEEPS its `src` data-URL as the transitional
 *      render channel (see the `TODO(ImageComponent.imageHash)` in
 *      `finalizeSourceImport`); the staged registry copy is what a later
 *      component migration flips to.
 *   3. **Unified warnings.** The `.fig` importer's `ImportWarning { nodeId?,
 *      feature, reason }` is ALREADY the unified shape, so the conversion's
 *      collected warnings ride straight onto `ir.warnings`.
 *
 * Image FILLS are not produced by the `.fig` importer (an image-filled node is
 * promoted to an image NODE by `mapNodeType`), so all imported images ride the
 * `imageNodeAssets` channel — same as web import.
 */
import type { SourceImportIR, SourceImportPage } from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import { computeImageHash } from '@/features/plugin-host/core/ports/imageHash';
import { decodeDataUrl } from '@/shared/utils/dataUrl';
import type { FigmaTreeNode } from './buildTree';
import type { FigmaBlob } from './parseFigFile';
import { convertFigmaTree } from './convertNode';
import { createWarningCollector } from './importWarnings';

/**
 * Reorder a converted node list parents-before-children.
 *
 * `convertFigmaTree` appends each node AFTER its subtree (children-first), but
 * the IR's parents-first invariant (and `insertNodeForest`, which finalize runs)
 * needs every node's parent already present. Walk the tree breadth-first from
 * the roots: emit a node once its parent is in, then queue its children. Nodes
 * unreachable from `rootIds` (shouldn't happen, but cheap to guard) are dropped —
 * they'd have no live parent anyway.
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

export function convertFigmaTreeToSourceIR(
  canvasNodes: readonly FigmaTreeNode[],
  blobs: FigmaBlob[],
  zipImages: Map<string, Uint8Array>,
  componentLibrary: Map<string, FigmaTreeNode>,
): SourceImportIR {
  const { warnings, push } = createWarningCollector();
  const assets = new Map<string, Uint8Array>();
  const pages: SourceImportPage[] = [];

  canvasNodes.forEach((canvasNode, i) => {
    const { nodes: converted, rootIds } = convertFigmaTree(
      canvasNode.children,
      blobs,
      zipImages,
      componentLibrary,
      push,
    );
    // Parents-first is the IR invariant `validateSourceIR` enforces; the
    // converter emits children-first, so reorder before the nodes leave here.
    const nodes = orderParentsFirst(converted, rootIds);

    const imageNodeAssets = new Map<string, string>();
    for (const node of nodes) {
      const src = node.components.image?.src;
      if (!src || !src.startsWith('data:')) continue;
      const decoded = decodeDataUrl(src);
      if (!decoded.ok) continue; // malformed data URL — the node keeps its src + renders from it
      const hash = computeImageHash(decoded.bytes);
      assets.set(hash, decoded.bytes); // identical bytes collapse to ONE entry (keyed on hash)
      imageNodeAssets.set(node.id, hash);
    }

    pages.push({
      meta: { name: canvasNode.node.name || `Page ${i + 1}` },
      nodes,
      rootIds,
      imageNodeAssets,
    });
  });

  return { pages, assets, warnings };
}
