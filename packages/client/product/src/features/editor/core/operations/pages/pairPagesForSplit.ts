export interface SplitPair {
  /** The page Main shows. */
  readonly main: string;
  /** The page beside it, or `null` for an empty side view to choose from. */
  readonly side: string | null;
}

/**
 * Which two pages a split made by dragging `pageId` onto a pane shows.
 *
 * A tab released over the SIDE pane goes beside the tab it sat next to — the
 * one before it, else the one after — the way a browser pairs a dragged tab
 * with its neighbour. Released over MAIN, it takes Main and is paired with
 * the tab after it; when it is the last tab there is nothing to pair with, and
 * the side opens empty so a canvas or a browser can be chosen there.
 */
export function pairPagesForSplit(
  tabs: readonly string[],
  pageId: string,
  pane: 'main' | 'side',
): SplitPair {
  const at = tabs.indexOf(pageId);
  const before = at > 0 ? tabs[at - 1]! : null;
  const after = at !== -1 && at < tabs.length - 1 ? tabs[at + 1]! : null;
  if (pane === 'main') return { main: pageId, side: after };
  const partner = before ?? after;
  return partner === null
    ? { main: pageId, side: null }
    : { main: partner, side: pageId };
}
