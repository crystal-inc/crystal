import type { BaseNode } from '@repo/engine/nodes';
import type { SceneTargetKey } from '@repo/engine/scene';

/**
 * The rows a lock above them holds: the engine's lock rule
 * (`isLockedOnCanvas`, a locked layer and everything inside it), read off a
 * pre-order Layers list in one pass instead of walking every row's ancestors.
 * A row's ancestors are the rows before it with a smaller depth, so only the
 * outermost open lock matters. A row's own lock is its own state, not this.
 */
export class AncestorLocks {
  private depth = -1;

  get holdsChildren(): boolean {
    return this.depth !== -1;
  }

  visit(row: { readonly node: BaseNode; readonly depth: number }): boolean {
    if (row.depth <= this.depth) this.depth = -1;
    if (this.holdsChildren) return true;
    if (row.node.components.appearance.locked) this.depth = row.depth;
    return false;
  }
}

export function rowsLockedByAncestor(
  rows: readonly {
    readonly key: SceneTargetKey;
    readonly node: BaseNode;
    readonly depth: number;
  }[],
): ReadonlySet<SceneTargetKey> {
  const held = new Set<SceneTargetKey>();
  const locks = new AncestorLocks();
  for (const row of rows) if (locks.visit(row)) held.add(row.key);
  return held;
}
