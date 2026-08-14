/** Resolve a stable collection reference, with one safe unstamped fallback. */
export function collectionItemIndexByIdentity(
  items: readonly { readonly referenceId?: string }[],
  itemId: string,
  itemIndex: number | undefined,
): number {
  const stableIndex = items.findIndex((item) => item.referenceId === itemId);
  if (stableIndex >= 0) return stableIndex;
  if (itemIndex !== undefined) {
    return items[itemIndex]?.referenceId === undefined ? itemIndex : -1;
  }
  const unstampedIndexes = items.flatMap((item, index) =>
    item.referenceId === undefined ? [index] : [],
  );
  return unstampedIndexes.length === 1 ? unstampedIndexes[0]! : -1;
}
