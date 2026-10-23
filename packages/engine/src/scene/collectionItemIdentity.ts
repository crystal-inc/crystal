/**
 * Resolve an item id against a VIEW of a collection (a POJO array), with one
 * safe fallback for LEGACY rows stored before ids were mandatory: when no item
 * carries `itemId`, the intent's transient `itemIndex` hint (or the only
 * unstamped item) names the row the id was fabricated for — and only an
 * unstamped row may be named that way, so the fallback can never redirect an
 * edit onto an item that has an identity of its own. Every row written today
 * has an id, so the fallback answers only for such legacy rows; the write
 * that follows stamps the id (`SceneGraphLike.ensureCollectionItemId`).
 */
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
