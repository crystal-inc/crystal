import { useCallback, useSyncExternalStore } from 'react';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import {
  pageThumbnailsFor,
  readPageThumbnails,
  subscribePageThumbnails,
  type PageThumbnail,
} from '../page-thumbnails/pageThumbnails';

/**
 * The open document's page pictures, ready before anyone asks for them.
 * Reading them also bakes any still waiting right away.
 */
export function usePageThumbnails(): ReadonlyMap<string, PageThumbnail> {
  const doc = useWorkspaceDoc();
  return useSyncExternalStore(
    useCallback(
      (listener) => {
        const stop = subscribePageThumbnails(doc, listener);
        pageThumbnailsFor(doc)?.prioritize();
        return stop;
      },
      [doc],
    ),
    useCallback(() => readPageThumbnails(doc), [doc]),
  );
}
