import type { BaseNode, NodeComponents } from './types';

export function hasComponent<K extends keyof NodeComponents>(
  node: BaseNode,
  key: K,
): node is BaseNode & { components: Required<Pick<NodeComponents, K>> } {
  return key in node.components && node.components[key] !== undefined;
}

/**
 * Component keys that mark a node as an inert container — invisible
 * to snapping, drop targets, and frame insertion. Add new keys here.
 */
const INERT_COMPONENT_KEYS: (keyof NodeComponents)[] = ['componentSet'];

export function isInertContainer(node: BaseNode): boolean {
  return INERT_COMPONENT_KEYS.some((key) => hasComponent(node, key));
}
