import { useCallback } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { effectivePageCanvasBackground } from '../pages/pageCanvasBackground';
import type { CanvasBackgroundPreferences } from '../stores/canvasPreferences';
import { useCanvasPreferences } from './useCanvasPreferences';
import { usePages } from './usePage';

/**
 * The active page's canvas background, and the edit that sets it.
 *
 * `background` is what the canvas shows — the page's own, else the reader's
 * default; `own` says whether the page has one. Setting it writes the PAGE —
 * one labelled undo step, shared with everyone on the document.
 */
export function usePageCanvasBackground(): {
  background: CanvasBackgroundPreferences;
  own: boolean;
  setBackground: (partial: Partial<CanvasBackgroundPreferences>) => void;
} {
  const doc = useWorkspaceDoc();
  // Subscribes to page changes, a background change among them.
  const { activePageId } = usePages();
  const { background: readerDefault } = useCanvasPreferences();
  const page = activePageId ? doc.getPage(activePageId) : undefined;
  const background = effectivePageCanvasBackground(page, readerDefault);
  const setBackground = useCallback(
    (partial: Partial<CanvasBackgroundPreferences>) => {
      if (!activePageId) return;
      runWorkspaceAction(doc, 'Canvas background', () => {
        const current = doc.getPage(activePageId);
        if (!current) return;
        doc.setPageCanvasBackground(activePageId, {
          ...effectivePageCanvasBackground(current, readerDefault),
          ...partial,
        });
      }).catch((error) =>
        console.error('Canvas background failed:', error),
      );
    },
    [activePageId, doc, readerDefault],
  );
  return { background, own: page?.canvasBackground != null, setBackground };
}
