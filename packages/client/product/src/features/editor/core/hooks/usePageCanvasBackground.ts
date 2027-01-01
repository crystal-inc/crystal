import { useCallback, useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { effectivePageCanvasBackground } from '../pages/pageCanvasBackground';
import type { CanvasBackgroundPreferences } from '../stores/canvasPreferences';
import { useCanvasPreferences } from './useCanvasPreferences';
import { useCanvasPageStore } from './useCanvasState';
import { useTheme } from './useTheme';

/** The canvas background `pageId` paints for this reader, in the current theme. */
export function useCanvasBackgroundOfPage(
  pageId: string | null,
): CanvasBackgroundPreferences {
  const doc = useWorkspaceDoc();
  const { theme } = useTheme();
  const { background: readerDefault } = useCanvasPreferences();
  const subscribe = useCallback(
    (changed: () => void) => doc.subscribePages(changed),
    [doc],
  );
  // A page is a live object that stays the same one while its colour changes,
  // so the values themselves are the snapshot: a read of the page during render
  // would be kept by the React Compiler for as long as the page is.
  const read = () =>
    effectivePageCanvasBackground(
      pageId ? doc.getPage(pageId) : undefined,
      readerDefault,
      theme,
    );
  const color = useSyncExternalStore(subscribe, () => read().color);
  const pattern = useSyncExternalStore(subscribe, () => read().pattern);
  return { color, pattern };
}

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
  const activePageId = useCanvasPageStore((state) => state.activePageId);
  const { theme } = useTheme();
  const { background: readerDefault } = useCanvasPreferences();
  const background = useCanvasBackgroundOfPage(activePageId);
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
