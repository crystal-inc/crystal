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
 * Text image Fills remain editable text. The shared paint staging pass lowers
 * their inline sources, including rich runs, into the same asset registry.
 */
import type { SourceImportIR, SourceImportPage } from '@repo/engine/import';
import {
  stageImageNodeAssets,
  stagePaintImageAssets,
} from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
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
  zipImages: Map<string, Uint8Array>,
  componentLibrary: Map<string, FigmaTreeNode>,
): SourceImportIR {
  const { warnings, push } = createWarningCollector();
  const assets = new Map<string, Uint8Array>();
  const pages: SourceImportPage[] = [];

  canvasNodes.forEach((canvasNode, i) => {
    const internal = canvasNode.node.internalOnly === true;
    // Figma's internal canvas: its components go to the library page; the rest is its own bookkeeping.
    const children = internal
      ? canvasNode.children.filter((child) =>
          LIBRARY_ROOT_TYPES.has(child.type),
        )
      : canvasNode.children;
    if (internal && children.length < canvasNode.children.length)
      push('Import', INTERNAL_CANVAS_SKIPPED);
    if (internal && children.length === 0) return;
    const { nodes: converted, rootIds } = convertFigmaTree(
      children,
      blobs,
      zipImages,
      componentLibrary,
      push,
    );
    // Parents-first is the IR invariant `validateSourceIR` enforces; the
    // converter emits children-first, so reorder before the nodes leave here.
    const paintAssets = stagePaintImageAssets(
      orderParentsFirst(converted, rootIds),
    );
    const nodes = paintAssets.nodes;
    for (const [hash, bytes] of paintAssets.assets) assets.set(hash, bytes);
    for (const failure of paintAssets.failures)
      push(
        'Image',
        failure.kind === 'decode-failed'
          ? failure.reason
          : 'Image Fill source was not inline',
        failure.nodeId,
      );

    // Stage this canvas's image nodes (shared with web import). The `.fig`
    // importer reproduces its historical silent skip — a non-data or undecodable
    // src keeps its inline `src` and renders from it — so staging `failures` are
    // ignored. Merge the page-local assets into the canvas-shared store; identical
    // bytes across canvases collapse to one entry (both keyed on the same hash).
    const { imageNodeAssets, assets: pageAssets } = stageImageNodeAssets(nodes);
    for (const [hash, bytes] of pageAssets) assets.set(hash, bytes);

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
