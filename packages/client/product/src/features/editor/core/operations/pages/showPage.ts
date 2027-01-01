import { afterNextPaint } from '@/shared/dom/afterNextPaint';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';

/** What a reader can tell the page they see. Scrolling is left out: it goes on by itself after a click. */
const COMMAND_EVENTS = [
  'keydown',
  'pointerdown',
  'pointerup',
  'click',
  'copy',
  'cut',
  'paste',
  'drop',
] as const;

/** Binds the page chosen last, while it still waits for its paint. */
let bindChoice: (() => void) | undefined;

/**
 * Bind the page chosen last now, before something acts on the page shown, which is still the one
 * being left. A command of the reader does so by itself; code that reads or changes the page shown
 * calls this first.
 */
export function settlePageChoice(): void {
  bindChoice?.();
}

/**
 * Show another page at the reader's choice. The canvas is marked as changing to it in this turn,
 * and the page itself is bound after the next paint: binding frames, measures and encodes all its
 * layers, which on a large page holds the thread far longer than a click may go unanswered.
 *
 * The newest choice wins, and a page bound by anyone else in the meantime stays.
 */
export function showPage(
  state: Pick<CanvasViewStatePorts, 'page' | 'rendererStatus'>,
  pageId: string,
  { exists, onShown }: { exists: () => boolean; onShown?: () => void },
): void {
  const { page, rendererStatus } = state;
  retireChoice();
  const leaving = page.getState().activePageId;
  if (leaving === pageId) {
    // Chosen again while it still loads, as a double-click does: it goes on loading.
    if (rendererStatus.getState().openingPageId !== pageId)
      rendererStatus.getState().setOpeningPage(null);
    onShown?.();
    return;
  }
  rendererStatus.getState().setOpeningPage(pageId);
  const bind = () => {
    if (bindChoice !== bind) return;
    retireChoice();
    if (page.getState().activePageId === leaving && exists()) {
      page.getState().setActivePageId(pageId);
      onShown?.();
    } else if (rendererStatus.getState().openingPageId === pageId)
      rendererStatus.getState().setOpeningPage(null);
  };
  bindChoice = bind;
  for (const type of COMMAND_EVENTS)
    document.addEventListener(type, settlePageChoice, true);
  afterNextPaint(bind);
}

function retireChoice(): void {
  bindChoice = undefined;
  for (const type of COMMAND_EVENTS)
    document.removeEventListener(type, settlePageChoice, true);
}
