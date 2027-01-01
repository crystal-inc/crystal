/**
 * A canvas's content is one sheet, moved and scaled about its centre. The sheet itself carries the
 * transform, unless a list scrolls inside it (`CanvasScrollList`). WebKit gives such a list a layer
 * of its own and then draws all that is under a transform above it as a picture at 100%, which it
 * moves and stretches: every text on the sheet goes soft. So around a scrolling list the sheet
 * comes apart: each piece beside the list carries the same transform about the same centre, and
 * the list scales its rows inside itself. The elements and their layout at 100% stay as they are.
 *
 * Only that layout is measured, when it may have changed. A pan or a zoom changes the sheet's
 * `--canvas-*` properties and the stylesheet does the rest. The list may be on its way somewhere
 * when it is measured, so that never resizes or scrolls it: either would stop it there.
 */

/** All that is on the sheet beside the list and beside what holds the list. */
function piecesBeside(list: Element, sheet: Element): Set<HTMLElement> {
  const pieces = new Set<HTMLElement>();
  for (let holder = list; holder !== sheet; holder = holder.parentElement!)
    for (const sibling of holder.parentElement!.children)
      if (sibling !== holder) pieces.add(sibling as HTMLElement);
  return pieces;
}

/** Gives `list` a copy of the sheet's view, its own until the next one. */
function showView(list: HTMLElement, sheet: HTMLElement) {
  for (const name of ['--canvas-x', '--canvas-y', '--canvas-scale'])
    list.style.setProperty(name, sheet.style.getPropertyValue(name));
}

/** How much of `box`'s width its scroll bar takes at 100%. */
function scrollBarWidth(box: HTMLElement): number {
  const now = box.offsetWidth - box.clientWidth;
  if (!now) return 0;
  // Scaled, it is rounded to whole px. An engine that draws a bar of its own has it at one size.
  const styled = getComputedStyle(box).getPropertyValue('--canvas-scroll-bar');
  return styled ? parseFloat(styled) : now;
}

/** Keeps `sheet`'s pieces and its scrolling list in place while its content or the window changes. */
export function bindCanvasSheet(sheet: HTMLElement): () => void {
  let pieces = new Set<HTMLElement>();
  let scroll: HTMLElement | null = null;
  /** How far the list is scrolled: in its own px at 100%, and the offset that is at `scale`. */
  let scrolled = { top: 0, scale: 1, offset: 0 };

  const currentScale = () =>
    Number(sheet.style.getPropertyValue('--canvas-scale'));
  /** Only an offset other than the one last set says anything new: that one was rounded. */
  const takeScrolled = () => {
    if (!scroll || scroll.scrollTop === scrolled.offset) return;
    const { scale } = scrolled;
    const offset = scroll.scrollTop;
    scrolled = { top: offset / scale, scale, offset };
  };
  /** Brings the list to the sheet's view, with the same row at its top. */
  const moveList = () => {
    if (!scroll) return;
    const scale = currentScale();
    const zoomed = scale !== scrolled.scale;
    if (zoomed) takeScrolled();
    showView(scroll, sheet);
    if (!zoomed) return;
    const { top } = scrolled;
    // Engines take whole px, and WebKit would cut the rest off.
    const offset = Math.round(top * scale);
    // Told to go where the page has it already, WebKit 27.2 stops a list that has just set off
    // where it is drawn, and the page is never told. Left alone, it scrolls on.
    if (scroll.scrollTop !== offset) scroll.scrollTop = offset;
    scrolled = { top, scale, offset: scroll.scrollTop };
  };

  /** Lays the rows out in `width` at 100%, and says whether that makes them scroll. */
  const layOut = (list: HTMLElement, rows: HTMLElement, width: number) => {
    list.style.setProperty('--canvas-list-width', `${width}px`);
    const height = rows.getBoundingClientRect().height / scrolled.scale;
    // Up, by less than layout can tell: a trace less than the rows need would show a scroll bar.
    const needed = Math.ceil(height * 1000) / 1000;
    list.style.setProperty('--canvas-list-height', `${needed}px`);
    return needed - list.getBoundingClientRect().height > 0.5;
  };
  /** Measures while no piece is transformed. The list itself never is, only its rows. */
  const measure = (list: HTMLElement, box: HTMLElement, rows: HTMLElement) => {
    const { width } = list.getBoundingClientRect();
    // Decided here for every zoom: rounded at some of them, rows that fit can be a px too tall.
    const scrolls = layOut(list, rows, width);
    box.toggleAttribute('data-canvas-list-scrolls', scrolls);
    if (scrolls) layOut(list, rows, width - scrollBarWidth(box));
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
      piece.removeAttribute('data-canvas-piece');
      if (!next.has(piece)) sizes.unobserve(piece);
    }
    for (const piece of next) if (!pieces.has(piece)) sizes.observe(piece);
    pieces = next;
    sheet.toggleAttribute('data-canvas-apart', !!list);
    if (!list || !box || !rows) {
      scroll = null;
      return;
    }
    if (scroll !== box) {
      sizes.observe(rows);
      scroll = box;
      scrolled = { top: 0, scale: currentScale(), offset: 0 };
      showView(box, sheet);
    }
    measure(list, box, rows);
    for (const piece of pieces) piece.setAttribute('data-canvas-piece', '');
    // Fewer rows may have brought the list back.
    takeScrolled();
  };

  const sizes = new ResizeObserver(arrange);
  const contents = new MutationObserver(arrange);
  contents.observe(sheet, { childList: true, subtree: true });
  // WebKit scrolls apart from the page. Only while a frame is made does it wait, and does the page
  // know where the list is. An offset set at another time throws a list on its way back. Until then
  // the list stays whole where it is painted, so that a press meets the row it aims at.
  let frame = 0;
  const views = new MutationObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(moveList);
  });
  views.observe(sheet, { attributes: true, attributeFilter: ['style'] });
  sheet.addEventListener('scroll', takeScrolled, {
    capture: true,
    passive: true,
  });
  // The list's height follows the window's.
  window.addEventListener('resize', arrange);
  arrange();
  return () => {
    for (const observer of [sizes, contents, views]) observer.disconnect();
    cancelAnimationFrame(frame);
    sheet.removeEventListener('scroll', takeScrolled, { capture: true });
    window.removeEventListener('resize', arrange);
  };
}
