import { useCallback, useSyncExternalStore } from 'react';
import type { CommentThread } from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

const NONE: readonly CommentThread[] = Object.freeze([]);

/** The document's comment threads on `pageId` (none for `null`), live. */
export function useComments(pageId: string | null): readonly CommentThread[] {
  const store = useWorkspaceDoc().comments;
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(listener),
    [store],
  );
  const read = useCallback(
    () => (pageId === null ? NONE : store.listThreads(pageId)),
    [store, pageId],
  );
  return useSyncExternalStore(subscribe, read, read);
}
