const NUMBERED = /^Page (\d+)$/;

/**
 * The name a new page gets: the next "Page N" after the highest one in the
 * document, so a strip of new pages reads Page 1, Page 2, Page 3 instead of a
 * row of identical "Untitled" tabs. Pages renamed to anything else do not take
 * part; a document with no numbered pages starts after its page count.
 */
export function nextPageName(pages: readonly { readonly name: string }[]) {
  const highest = pages.reduce((max, page) => {
    const match = NUMBERED.exec(page.name);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `Page ${Math.max(highest, pages.length) + 1}`;
}
