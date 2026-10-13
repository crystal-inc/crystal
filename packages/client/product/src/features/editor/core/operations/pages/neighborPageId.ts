/**
 * The page that takes over when `pageId` goes away: the next one in `order`
 * that survives, else the nearest surviving one before it — the tab beside
 * the one that closed, as a browser does, rather than the first page of the
 * document. `null` when nothing survives.
 */
export function neighborPageId(
  order: readonly string[],
  pageId: string,
  leaving: ReadonlySet<string>,
): string | null {
  const at = order.indexOf(pageId);
  if (at === -1) return order.find((id) => !leaving.has(id)) ?? null;
  for (let index = at + 1; index < order.length; index++)
    if (!leaving.has(order[index]!)) return order[index]!;
  for (let index = at - 1; index >= 0; index--)
    if (!leaving.has(order[index]!)) return order[index]!;
  return null;
}
