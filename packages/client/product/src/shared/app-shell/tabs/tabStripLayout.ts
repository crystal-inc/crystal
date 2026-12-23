import { connectScrollFade } from '@/shared/scroll/connectScrollFade';

/** How far in from the strip's ends the open tab is brought: clear of their fade. */
const REVEAL_INSET = 16;

/**
 * What CSS cannot do for the strip: fade its ends while tabs are scrolled out
 * of it, scroll it with a plain mouse wheel, and bring the open tab into view.
 */
export function connectEditorTabStrip(strip: HTMLElement): () => void {
  const viewport = strip.querySelector<HTMLElement>('.editor-tab-viewport')!;
  const row = viewport.querySelector<HTMLElement>('.editor-tab-row')!;
  const disconnectFade = connectScrollFade(viewport, row, 'x');

  let activeTab: string | undefined;
  const revealActive = () => {
    const tab = strip.querySelector<HTMLElement>(
      '[data-page-tab-id][aria-selected="true"]',
    );
    if (!tab || tab.dataset.pageTabId === activeTab) return;
    // A strip opening with its column has no width yet; its resize asks again.
    if (viewport.clientWidth === 0) return;
    activeTab = tab.dataset.pageTabId;
    const bounds = viewport.getBoundingClientRect();
    const card = tab.getBoundingClientRect();
    const inset = Math.min(
      REVEAL_INSET,
      Math.max(0, (bounds.width - card.width) / 2),
    );
    const start = card.left - (bounds.left + inset);
    const end = card.right - (bounds.right - inset);
    viewport.scrollLeft +=
      start < 0 ? start : Math.max(0, Math.min(card.left - bounds.left, end));
  };
  const mutations = new MutationObserver(revealActive);
  mutations.observe(row, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-selected'],
  });

  const resizes = new ResizeObserver(revealActive);
  resizes.observe(viewport);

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
  viewport.addEventListener('wheel', onWheel, { passive: false });
  revealActive();
  return () => {
    disconnectFade();
    mutations.disconnect();
    resizes.disconnect();
    viewport.removeEventListener('wheel', onWheel);
  };
}
