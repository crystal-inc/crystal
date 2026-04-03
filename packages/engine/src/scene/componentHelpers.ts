import type { BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import type { SceneGraph } from './SceneGraph';

export function resolveChildrenIds(graph: SceneGraph, node: BaseNode): string[] {
  if (hasComponent(node, 'instance')) {
    const variant = graph.getNode(node.components.instance.activeVariantId);
    if (!variant || !hasComponent(variant, 'children')) return [];
    return variant.components.children.childrenIds;
  }
  if (hasComponent(node, 'children')) {
    return node.components.children.childrenIds;
  }
  return [];
}
