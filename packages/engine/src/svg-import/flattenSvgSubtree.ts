import type { BaseNode } from '../nodes/types';

/** Move a parser-owned SVG tree into a flat, parents-first import draft. */
export function flattenSvgSubtree(
  node: BaseNode,
  parentId: string | null,
  nodes: BaseNode[],
): void {
  const withChildren = node as BaseNode & { _children?: BaseNode[] };
  const children = withChildren._children;
  delete withChildren._children;
  node.parentId = parentId;
  nodes.push(node);
  if (children) {
    for (const child of children) flattenSvgSubtree(child, node.id, nodes);
  }
}
