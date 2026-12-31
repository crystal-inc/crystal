/**
 * A canvas's content is one sheet, moved and scaled about its centre. The sheet itself carries the
 * transform, unless a list scrolls inside it (`CanvasScrollList`). WebKit gives such a list a layer
 * of its own and then draws all that is under a transform above it as a picture at 100%, which it
 * moves and stretches: every text on the sheet goes soft. So around a scrolling list the sheet
 * comes apart: each piece beside the list carries the same transform about the same centre, and
 * the list scales its rows inside itself. The elements and their layout at 100% stay as they are.
 *
 * Only that layout is measured, when it may have changed. A pan or a zoom changes the sheet's
 * `--canvas-*` properties and the stylesheet does the rest.
 */
const AT_FULL_SIZE = {
  '--canvas-x': '0px',
  '--canvas-y': '0px',
  '--canvas-scale': '1',
};

/** All that is on the sheet beside the list and beside what holds the list. */
function piecesBeside(list: Element, sheet: Element): Set<HTMLElement> {
  const pieces = new Set<HTMLElement>();
  for (let holder = list; holder !== sheet; holder = holder.parentElement!)
    for (const sibling of holder.parentElement!.children)
      if (sibling !== holder) pieces.add(sibling as HTMLElement);
  return pieces;
}

/** Runs `measure` with the sheet unmoved at 100%. Nothing is painted in between. */
function atFullSize({ style }: HTMLElement, measure: () => void) {
  const view = Object.keys(AT_FULL_SIZE).map(
    (name) => [name, style.getPropertyValue(name)] as const,
  );
  for (const [name, value] of Object.entries(AT_FULL_SIZE))
    style.setProperty(name, value);
  measure();
  for (const [name, value] of view) style.setProperty(name, value);
}

/** Keeps `sheet`'s pieces and its scrolling list in place while its content or the window changes. */
export function bindCanvasSheet(sheet: HTMLElement): () => void {
  let pieces = new Set<HTMLElement>();
  let scroll: HTMLElement | null = null;
  /** How far the list is scrolled, in its own px at 100%, and the scale that was last applied at. */
  let scrolled = { top: 0, scale: 1 };

  const keepScrolled = (top: number) => {
    const scale = Number(sheet.style.getPropertyValue('--canvas-scale'));
    scrolled = { top, scale };
    if (scroll) scroll.scrollTop = top * scale;
  };
  const measure = (list: HTMLElement, box: HTMLElement, rows: HTMLElement) => {
    const takeHeight = () =>
      list.style.setProperty(
        '--canvas-list-height',
        `${rows.getBoundingClientRect().height}px`,
      );
    list.style.removeProperty('--canvas-list-width');
    takeHeight();
    // The height decides whether there is a scroll bar, and the bar how wide the rows are.
    const width = list.getBoundingClientRect().width;
    const scrollBar = box.offsetWidth - box.clientWidth;
    list.style.setProperty('--canvas-list-width', `${width - scrollBar}px`);
    takeHeight();
    const whole = sheet.getBoundingClientRect();
    for (const element of [list, ...pieces]) {
      const { x, y } = element.getBoundingClientRect();
      const fromCentreX = x - whole.x - whole.width / 2;
      const fromCentreY = y - whole.y - whole.height / 2;
      element.style.setProperty('--canvas-from-centre-x', `${fromCentreX}px`);
      element.style.setProperty('--canvas-from-centre-y', `${fromCentreY}px`);
    }
  };
  const arrange = () => {
    const list = sheet.querySelector<HTMLElement>('[data-canvas-list]');
    const box = list?.firstElementChild as HTMLElement | undefined;
    const rows = box?.querySelector<HTMLElement>('[data-canvas-list-content]');
    const next = list ? piecesBeside(list, sheet) : new Set<HTMLElement>();
    for (const piece of pieces) {
      if (next.has(piece)) continue;
      piece.removeAttribute('data-canvas-piece');
      sizes.unobserve(piece);
    }
    for (const piece of next) {
      if (pieces.has(piece)) continue;
      piece.setAttribute('data-canvas-piece', '');
      sizes.observe(piece);
    }
    pieces = next;
    sheet.toggleAttribute('data-canvas-apart', !!list);
    if (!list || !box || !rows) {
      scroll = null;
      return;
    }
    const sameList = scroll === box;
    if (!sameList) sizes.observe(rows);
    scroll = box;
    atFullSize(sheet, () => measure(list, box, rows));
    keepScrolled(sameList ? scrolled.top : 0);
  };

  const sizes = new ResizeObserver(arrange);
  const contents = new MutationObserver(arrange);
  contents.observe(sheet, { childList: true, subtree: true });
  const views = new MutationObserver(() => {
    const scale = Number(sheet.style.getPropertyValue('--canvas-scale'));
    if (scale !== scrolled.scale) keepScrolled(scrolled.top);
  });
  views.observe(sheet, { attributes: true, attributeFilter: ['style'] });
  const onScroll = () => {
    const { top, scale } = scrolled;
    // Scroll offsets are whole px, so one that only rounds what was asked for says nothing new.
    if (scroll && Math.abs(scroll.scrollTop - top * scale) >= 1)
      scrolled = { top: scroll.scrollTop / scale, scale };
  };
  sheet.addEventListener('scroll', onScroll, { capture: true, passive: true });
  // The list's height follows the window's.
  window.addEventListener('resize', arrange);
  arrange();
  return () => {
    for (const observer of [sizes, contents, views]) observer.disconnect();
    sheet.removeEventListener('scroll', onScroll, { capture: true });
    window.removeEventListener('resize', arrange);
  };
}
