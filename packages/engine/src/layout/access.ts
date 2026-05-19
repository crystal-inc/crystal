import type { BaseNode } from '../nodes/types';
import type { LayoutConfig } from './types';

/** Returns the auto-layout config of this node, or `null` when none is set.
 *  Single source of truth for "does this specific node host an active
 *  auto-layout?" — used by gestures, the property panel, and any code that
 *  must branch on the runtime state of a node's layout. */
export function getNodeAutoLayout(node: BaseNode): LayoutConfig | null {
  return node.components.children?.layout ?? null;
}

/** Predicate variant of `getNodeAutoLayout`. */
export function hasAutoLayout(node: BaseNode): boolean {
  return getNodeAutoLayout(node) != null;
}
