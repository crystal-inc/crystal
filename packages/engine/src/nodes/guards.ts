import type { BaseNode, NodeComponents } from './types';

/**
 * Component-presence type guard. Used widely across engine/renderer/web for
 * narrowing `node.components[key]` to non-undefined. Separate from `typeConfig/`
 * because this is a generic runtime check on data shape, not part of any
 * declarative config.
 */
export function hasComponent<
  K extends keyof NodeComponents,
  Node extends BaseNode = BaseNode,
>(
  node: Node,
  key: K,
): node is Node & { components: Required<Pick<Node['components'], K>> } {
  return key in node.components && node.components[key] !== undefined;
}
