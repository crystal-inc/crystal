import { afterNextPaint } from '@/shared/dom/afterNextPaint';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';

/** The reader's newest choice: an older one still waiting for its paint gives way to it. */
let newestChoice: object | undefined;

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
  const choice = (newestChoice = {});
  const leaving = page.getState().activePageId;
  if (leaving === pageId) {
    // Chosen again while it still loads, as a double-click does: it goes on loading.
    if (rendererStatus.getState().openingPageId !== pageId)
      rendererStatus.getState().setOpeningPage(null);
    onShown?.();
    return;
  }
  rendererStatus.getState().setOpeningPage(pageId);
  afterNextPaint(() => {
    if (newestChoice !== choice) return;
    if (page.getState().activePageId === leaving && exists()) {
      page.getState().setActivePageId(pageId);
      onShown?.();
    } else if (rendererStatus.getState().openingPageId === pageId)
      rendererStatus.getState().setOpeningPage(null);
  });
}
