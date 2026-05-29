import type { WebImportLayerNode } from '@repo/api-contracts';
import type { NodeType } from '@repo/engine/nodes';

/**
 * Map a captured layer-tree `kind` to its engine `NodeType`.
 *
 * No 'group' node type exists in the engine, so container kinds (`frame`)
 * become frames. `svg` maps to the engine `path` node — the actual path
 * geometry is filled in by the tree assembler (best-effort v1).
 */
const KIND_TO_NODE_TYPE: Record<WebImportLayerNode['kind'], NodeType> = {
  frame: 'frame',
  rect: 'rect',
  ellipse: 'ellipse',
  text: 'text',
  image: 'image',
  svg: 'path',
};

export function mapKind(kind: WebImportLayerNode['kind']): NodeType {
  return KIND_TO_NODE_TYPE[kind];
}
