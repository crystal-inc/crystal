import type { BaseNode } from '@repo/engine/nodes';
import type { SceneTargetKey } from '@repo/engine/scene';

/**
 * The rows a lock above them holds: the engine's lock rule
 * (`isLockedOnCanvas`, a locked layer and everything inside it), read off a
 * pre-order Layers list in one pass instead of walking every row's ancestors.
 * A row's ancestors are the rows before it with a smaller depth, so only the
 * outermost open lock matters. A row's own lock is its own state, not this.
 */
export function rowsLockedByAncestor(
  rows: readonly {
    readonly key: SceneTargetKey;
    readonly node: BaseNode;
    readonly depth: number;
  }[],
): ReadonlySet<SceneTargetKey> {
  const held = new Set<SceneTargetKey>();
  let lockedDepth = -1;
  for (const row of rows) {
    if (lockedDepth !== -1 && row.depth <= lockedDepth) lockedDepth = -1;
    if (lockedDepth !== -1) held.add(row.key);
    else if (row.node.components.appearance.locked) lockedDepth = row.depth;
  }
  return held;
}
