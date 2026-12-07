type ActionWidth = Readonly<{ icon: number; full: number }>;

interface StripLayoutInput {
  available: number;
  windowWidth: number;
  pageTabs: number;
  spaceTabs: number;
  onePage: number;
  oneSpace: number;
  pageAction: ActionWidth;
  spaceAction: ActionWidth;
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

export function tabStripLayout({
  available,
  windowWidth,
  pageTabs,
  spaceTabs,
  onePage,
  oneSpace,
  pageAction,
  spaceAction,
}: StripLayoutInput) {
  const hasSpaces = spaceTabs > 0;
  const fit = (pageLabel: boolean, spaceLabel: boolean) => {
    const pageButton = pageLabel ? pageAction.full : pageAction.icon;
    const spaceButton = spaceLabel ? spaceAction.full : spaceAction.icon;
    const pageDemand = pageTabs + pageButton;
    const spaceDemand = spaceTabs + spaceButton;
    // Protect one Page before reserving a full Space. Neither lane can take
    // the other lane's add button, even when both full cards cannot fit.
    const pageMinimum = Math.min(
      pageDemand,
      onePage + pageButton,
      Math.max(0, available - spaceButton),
    );
    const spaceRoom = Math.max(0, available - pageMinimum);
    const spaceMinimum = Math.min(
      spaceDemand,
      oneSpace + spaceButton,
      spaceRoom,
    );
    const reservedForSpaces = Math.min(
      spaceDemand,
      spaceRoom,
      Math.max(spaceMinimum, hasSpaces ? available / 3 : spaceButton),
    );
    const pages = Math.min(
      pageDemand,
      Math.max(pageMinimum, available - reservedForSpaces),
    );
    const spaces = Math.min(
      spaceDemand,
      Math.max(spaceMinimum, available - pages),
    );
    return {
      pages,
      spaces,
      spaceMinimum,
      pageLabel,
      spaceLabel,
      pageButton,
      spaceButton,
    };
  };

  const compact = fit(false, false);
  const keepsCardsVisible = (layout: ReturnType<typeof fit>) =>
    layout.pages + 0.25 >=
      Math.min(
        onePage + layout.pageButton,
        compact.pages + layout.pageButton - pageAction.icon,
      ) &&
    layout.spaces + 0.25 >=
      Math.min(
        oneSpace + layout.spaceButton,
        compact.spaces + layout.spaceButton - spaceAction.icon,
      );
  const full = fit(true, true);
  const fullDemand = pageTabs + pageAction.full + spaceTabs + spaceAction.full;
  if (
    fullDemand <= available ||
    (windowWidth >= LABEL_BREAKPOINT && keepsCardsVisible(full))
  ) {
    return full;
  }

  // Below the breakpoint, keep only the preferred label if it leaves room for
  // the page row and the protected cards. With no Space, advertise opening one.
  const preferred = fit(hasSpaces, !hasSpaces);
  const pageWidthNeeded =
    pageTabs + (hasSpaces ? pageAction.full : pageAction.icon);
  return preferred.pages + 0.25 >= pageWidthNeeded &&
    keepsCardsVisible(preferred)
    ? preferred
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

function readLane(strip: HTMLElement, kind: 'pages' | 'spaces') {
  const lane = strip.querySelector<HTMLElement>(`.editor-tab-lane--${kind}`)!;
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
  const pages = readLane(strip, 'pages');
  const spaces = readLane(strip, 'spaces');
  const divider = strip.querySelector<HTMLElement>('.editor-tab-divider')!;
  const sync = () => {
    const dividerStyle = getComputedStyle(divider);
    const budget = Math.max(
      0,
      widthOf(strip) -
        (divider.hidden
          ? 0
          : widthOf(divider) +
            pixels(dividerStyle, 'margin-left') +
            pixels(dividerStyle, 'margin-right')),
    );
    // A hidden lane or action takes no room.
    const spacesShown = !spaces.lane.hidden;
    const spaceActionShown = spacesShown && !spaces.button.closest('[hidden]');
    const next = tabStripLayout({
      available: budget,
      windowWidth: document.documentElement.clientWidth,
      pageTabs: widthOf(pages.row),
      spaceTabs: spacesShown ? widthOf(spaces.row) : 0,
      onePage: firstTabWidth(pages.row),
      oneSpace: spacesShown ? firstTabWidth(spaces.row) : 0,
      pageAction: actionWidth(pages.button, pages.label),
      spaceAction: spaceActionShown
        ? actionWidth(spaces.button, spaces.label)
        : { icon: 0, full: 0 },
    });
    pages.button.toggleAttribute('data-icon-only', !next.pageLabel);
    spaces.button.toggleAttribute('data-icon-only', !next.spaceLabel);
    setPixels(strip, '--tab-pages-width', next.pages);
    setPixels(strip, '--tab-spaces-width', next.spaces);
    // A chat panel or an unusually small window can leave less room than a
    // full card and the controls take. Keep the trailing chrome reachable.
    setPixels(
      strip,
      '--tab-spaces-min',
      Math.min(next.spaceMinimum, next.spaces),
    );
  };

  const lanes = [pages, spaces];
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
        target === pages.row ||
        target === spaces.row ||
        attributeName === 'hidden',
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
  const wheelAndScroll = lanes.map(({ viewport }, index) => {
    let snapTimer = 0;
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
      if (index === 1) {
        viewport.toggleAttribute('data-wheel-scrolling', true);
        window.clearTimeout(snapTimer);
        snapTimer = window.setTimeout(
          () => viewport.removeAttribute('data-wheel-scrolling'),
          120,
        );
      }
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
      window.clearTimeout(snapTimer);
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
