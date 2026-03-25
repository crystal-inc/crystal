import type { BaseNode, NodeComponents } from './types';

export function hasComponent<K extends keyof NodeComponents>(
  node: BaseNode,
  key: K,
): node is BaseNode & { components: Required<Pick<NodeComponents, K>> } {
  return key in node.components && node.components[key] !== undefined;
}
