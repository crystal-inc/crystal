/**
 * Where a Layers-panel drop lands in the target parent's child list.
 *
 * Two conversions happen here, and both are easy to get wrong in a caller:
 *
 * The panel renders a parent's children in REVERSE `sys:index` order — the
 * topmost row is the LAST child — so a row's `before` edge (its top) is the
 * slot AFTER that child in index order, and its `after` edge the slot before.
 *
 * `siblings` is the list as it stands BEFORE the move, dragged node included,
 * because that is the list `SceneGraph.moveNode` itself measures its `index`
 * against (`BatchSiblingAllocator.computeIndexAt` places the node between
 * `siblings[index - 1]` and `siblings[index]`, and the source is still one of
 * them). The remove-then-insert correction that a splice-style API would need
 * is therefore WRONG here: it lands every upward drag one slot short, and a
 * one-row drag not at all.
 *
 * Returns `null` when `targetId` is not among `siblings`.
 */
export function layerDropIndex(
  siblings: readonly string[],
  placement: 'before' | 'after',
  targetId: string,
): number | null {
  const targetIdx = siblings.indexOf(targetId);
  if (targetIdx === -1) return null;
  return placement === 'before' ? targetIdx + 1 : targetIdx;
}

/**
 * Whether dropping `sourceId` at `index` inside its own current sibling list
 * would leave the order unchanged — the slot on either side of the node itself.
 * False when `sourceId` isn't in the list, since that drop is a reparent.
 */
export function isLayerDropNoOp(
  siblings: readonly string[],
  sourceId: string,
  index: number,
): boolean {
  const srcIdx = siblings.indexOf(sourceId);
  if (srcIdx === -1) return false;
  return index === srcIdx || index === srcIdx + 1;
}
