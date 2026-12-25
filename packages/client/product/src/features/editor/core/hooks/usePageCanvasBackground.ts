import { useCallback } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { effectivePageCanvasBackground } from '../pages/pageCanvasBackground';
import type { CanvasBackgroundPreferences } from '../stores/canvasPreferences';
import { useCanvasPreferences } from './useCanvasPreferences';
import { usePages } from './usePage';
import { useTheme } from './useTheme';

/**
 * The active page's canvas background, and the edit that sets it.
 *
 * Capture the page and theme together so a drag commits to the colour it
 * started editing. Switching themes is a read and creates no undo entry.
 */
export function usePageCanvasBackground(): {
  background: CanvasBackgroundPreferences;
  setColor: (color: string) => void;
} {
  const doc = useWorkspaceDoc();
  // Subscribes to page changes, a background change among them.
  const { activePageId } = usePages();
  const { theme } = useTheme();
  const { background: readerDefault } = useCanvasPreferences();
  const page = activePageId ? doc.getPage(activePageId) : undefined;
  const background = effectivePageCanvasBackground(page, readerDefault, theme);
  const setColor = useCallback(
    (color: string) => {
      if (!activePageId) return;
      runWorkspaceAction(doc, 'Canvas background', () => {
        const current = doc.getPage(activePageId);
        if (!current) return;
        if (theme === 'dark') {
          doc.setPageDarkCanvasColor(activePageId, color);
          return;
        }
        doc.setPageCanvasBackground(activePageId, {
          color,
          pattern: current.canvasBackground?.pattern ?? readerDefault.pattern,
        });
      }).catch((error) => console.error('Canvas background failed:', error));
    },
    [activePageId, doc, readerDefault.pattern, theme],
  );
  return { background, setColor };
}
