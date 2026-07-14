import type { BaseNode, ConstraintsComponent } from '../nodes/types';

/**
 * The default constraint when a node carries no `constraints` component:
 * top-left pin on both axes (`min`/`min`) — the mainstream tool's AND Penpot's default.
 * Returned as a FRESH object each call so callers can merge onto it safely
 * without mutating a shared reference.
 */
export function getNodeConstraints(node: BaseNode): ConstraintsComponent {
  const c = node.components.constraints;
  return c ? { horizontal: c.horizontal, vertical: c.vertical } : { horizontal: 'min', vertical: 'min' };
}
