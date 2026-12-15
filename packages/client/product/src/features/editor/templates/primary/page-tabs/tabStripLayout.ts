type ActionWidth = Readonly<{ icon: number; full: number }>;

interface StripLayoutInput {
  available: number;
  windowWidth: number;
  pageTabs: number;
  onePage: number;
  pageAction: ActionWidth;
}

const LABEL_BREAKPOINT = 900;
const EDGE_FADE = 16;

export function tabViewportOverflow(viewport: HTMLElement, width: number) {
  const overflow = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
  return {
    overflow,
    fadeLeft: Math.min(EDGE_FADE, width / 2, Math.max(0, viewport.scrollLeft)),
    fadeRight: Math.min(
      EDGE_FADE,
      width / 2,
      Math.max(0, overflow - viewport.scrollLeft),
    ),
  };
}

/** The pages lane's width, and whether its New page control shows its label. */
export function tabStripLayout({
  available,
  windowWidth,
  pageTabs,
  onePage,
  pageAction,
}: StripLayoutInput) {
  const fit = (pageLabel: boolean) => {
    const pageButton = pageLabel ? pageAction.full : pageAction.icon;
    return {
      pages: Math.min(pageTabs + pageButton, Math.max(0, available)),
      pageLabel,
      pageButton,
    };
  };
  const compact = fit(false);
  const full = fit(true);
  // The label never costs the reader a whole card.
  const keepsCardsVisible =
    full.pages + 0.25 >=
    Math.min(
      onePage + full.pageButton,
      compact.pages + full.pageButton - pageAction.icon,
    );
  return pageTabs + pageAction.full <= available ||
    (windowWidth >= LABEL_BREAKPOINT && keepsCardsVisible)
    ? full
    : compact;
}

const widthOf = (node: Element) => node.getBoundingClientRect().width;
const pixels = (style: CSSStyleDeclaration, name: string) =>
  parseFloat(style.getPropertyValue(name)) || 0;

function setPixels(node: HTMLElement, name: string, width: number) {
  const value = width + 'px';
  if (node.style.getPropertyValue(name) !== value)
    node.style.setProperty(name, value);
}

function actionWidth(button: HTMLElement, label: HTMLElement): ActionWidth {
  const style = getComputedStyle(button);
  return {
    icon: pixels(style, '--add-icon-only-width'),
    full:
      widthOf(label) +
      pixels(style, '--add-glyph-width') +
      pixels(style, '--add-gap') +
      pixels(style, '--add-start') +
      pixels(style, '--add-end'),
  };
}

function readLane(strip: HTMLElement) {
  const lane = strip.querySelector<HTMLElement>('.editor-tab-lane--pages')!;
  return {
    lane,
    viewport: lane.querySelector<HTMLElement>('.editor-tab-viewport')!,
    row: lane.querySelector<HTMLElement>('.editor-tab-row')!,
    button: lane.querySelector<HTMLElement>('.editor-tab-add')!,
    label: lane.querySelector<HTMLElement>('.editor-tab-add-label')!,
  };
}

function firstTabWidth(row: HTMLElement) {
  const first = row.firstElementChild;
  if (!first) return 0;
  const rowStyle = getComputedStyle(row);
  const slotStyle = getComputedStyle(first);
  return (
    widthOf(first) +
    pixels(rowStyle, 'padding-left') +
    pixels(rowStyle, 'padding-right') +
    pixels(slotStyle, 'margin-left') +
    pixels(slotStyle, 'margin-right')
  );
}

export function connectEditorTabStrip(strip: HTMLElement): () => void {
  const pages = readLane(strip);
  const sync = () => {
    const next = tabStripLayout({
      available: widthOf(strip),
      windowWidth: document.documentElement.clientWidth,
      pageTabs: widthOf(pages.row),
      onePage: firstTabWidth(pages.row),
      pageAction: actionWidth(pages.button, pages.label),
    });
    pages.button.toggleAttribute('data-icon-only', !next.pageLabel);
    setPixels(strip, '--tab-pages-width', next.pages);
  };

  const lanes = [pages];
  const syncFade = (viewport: HTMLElement) => {
    const { overflow, fadeLeft, fadeRight } = tabViewportOverflow(
      viewport,
      widthOf(viewport),
    );
    viewport.toggleAttribute('data-tabs-overflowing', overflow > 0);
    setPixels(viewport, '--tab-strip-fade-left', fadeLeft);
    setPixels(viewport, '--tab-strip-fade-right', fadeRight);
  };
  const observer = new ResizeObserver(() => {
    sync();
    for (const { viewport } of lanes) syncFade(viewport);
  });
  for (const node of [
    strip,
    ...lanes.flatMap(({ viewport, row, label }) => [viewport, row, label]),
  ])
    observer.observe(node);

  let activeTab: string | undefined;
  const revealActive = () => {
    const tab = strip.querySelector<HTMLElement>(
      '[data-page-tab-id][aria-selected="true"]',
    );
    if (!tab || tab.dataset.pageTabId === activeTab) return;
    activeTab = tab.dataset.pageTabId;
    const viewport = tab.closest<HTMLElement>('.editor-tab-viewport');
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const card = tab.getBoundingClientRect();
    const inset = Math.min(
      EDGE_FADE,
      Math.max(0, (bounds.width - card.width) / 2),
    );
    const start = card.left - (bounds.left + inset);
    const end = card.right - (bounds.right - inset);
    viewport.scrollLeft += start < 0 ? start : Math.max(0, end);
  };

  const mutations = new MutationObserver((records) => {
    // Slots have a fixed width in each lane. Only a change to the row's slots
    // or to visibility can alter the allocation here. ResizeObserver handles
    // changes to the measured boxes, including the add-button labels.
    const allocationChanged = records.some(
      ({ target, attributeName }) =>
        target === pages.row || attributeName === 'hidden',
    );
    if (allocationChanged) sync();
    revealActive();
  });
  mutations.observe(strip, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-selected', 'hidden'],
  });
  const wheelAndScroll = lanes.map(({ viewport }) => {
    const onScroll = () => syncFade(viewport);
    const onWheel = (event: WheelEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        viewport.scrollWidth <= viewport.clientWidth
      )
        return;
      const step =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? viewport.clientWidth
            : 1;
      viewport.scrollLeft += event.deltaY * step;
      event.preventDefault();
    };
    viewport.addEventListener('scroll', onScroll, { passive: true });
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      viewport.removeEventListener('scroll', onScroll);
      viewport.removeEventListener('wheel', onWheel);
    };
  });
  const onResize = () => sync();
  window.addEventListener('resize', onResize);
  sync();
  revealActive();
  return () => {
    observer.disconnect();
    mutations.disconnect();
    window.removeEventListener('resize', onResize);
    for (const dispose of wheelAndScroll) dispose();
  };
}
