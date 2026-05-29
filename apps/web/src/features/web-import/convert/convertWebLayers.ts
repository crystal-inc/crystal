import { generateId } from '@repo/shared';
import type {
  WebImportAsset,
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { mapKind } from './mapKind';
import { convertTransform } from './convertTransform';
import { convertFills } from './convertPaint';
import { convertText } from './convertText';
import { resolveImageSrc } from './convertImage';

export interface ConvertResult {
  nodes: BaseNode[];
  rootIds: string[];
}

/**
 * Build one engine node from a captured layer node, append it (and its
 * descendants) to `nodes`, and return its id. Parents are pushed BEFORE their
 * children so the resulting array is already in insert order for the scene
 * graph (a parent must exist before a child references it via parentId).
 */
function processNode(
  layer: WebImportLayerNode,
  parentId: string | null,
  assets: readonly WebImportAsset[],
  nodes: BaseNode[],
): string {
  const nodeType = mapKind(layer.kind);
  const transform = convertTransform(layer.rect);
  const node = createNode(nodeType, { transform });

  node.id = generateId();
  node.name = layer.name;
  node.parentId = parentId;

  node.components.appearance = {
    opacity: layer.opacity,
    visible: true,
    locked: false,
    blendMode: 'normal',
  };

  // Fills: solid fills convert; image-type fills are handled via the image
  // component (image nodes carry their src separately, not as a fill).
  if (node.components.fills) {
    node.components.fills = { fills: convertFills(layer.fills) };
  }

  if (node.components.cornerRadius) {
    node.components.cornerRadius = { cornerRadius: layer.cornerRadius };
  }

  if (layer.kind === 'text') {
    node.components.text = convertText(layer);
  }

  if (layer.kind === 'image') {
    const src = resolveImageSrc(layer.assetId, assets);
    if (src) {
      node.components.image = { src, fit: 'fill' };
    }
  }

  // svg → path (best-effort v1): the engine has no SVG-markup importer yet, so
  // the node keeps its default empty path. The raw `layer.svg` markup is not
  // decoded into bezier subpaths here — that fidelity gap is left for a later
  // unit once an SVG-to-path decoder exists.

  nodes.push(node);

  if (layer.kind === 'frame') {
    for (const child of layer.children) {
      processNode(child, node.id, assets, nodes);
    }
  }

  return node.id;
}

/**
 * Convert a captured `WebImportLayerTree` into engine nodes. Pure: builds the
 * full `BaseNode[]` (parents before children) and the root id list. The caller
 * (a later insert unit) is responsible for adding these to a SceneGraph.
 */
export function convertWebLayers(tree: WebImportLayerTree): ConvertResult {
  const nodes: BaseNode[] = [];
  const rootId = processNode(tree.root, null, tree.assets, nodes);
  return { nodes, rootIds: [rootId] };
}
