import type { BaseNode } from '../nodes/types';
import type { LayoutConfig, PrimaryAxisAlign } from './types';

/** The primary-axis modes that DISTRIBUTE free space (vs the packed
 *  `min`/`center`/`max` positional modes). Single source of truth so the
 *  property panel can keep the alignment grid in cross-axis-only mode while any
 *  distribution is active. */
export function isDistributedAlign(align: PrimaryAxisAlign): boolean {
  return (
    align === 'space-between' ||
    align === 'space-around' ||
    align === 'space-evenly'
  );
}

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
