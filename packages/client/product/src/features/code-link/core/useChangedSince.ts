import { useCallback, useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';

/** Whether the file changed since it was at `revision`. */
export function useChangedSince(doc: WorkspaceDoc, revision: string): boolean {
  return useSyncExternalStore(
    useCallback(
      (notify) => {
        // it never is what it was again, so the first change is the only news
        const stop = doc.subscribeRevision(() => {
          if (doc.getRevision() === revision) return;
          stop();
          notify();
        });
        return stop;
      },
      [doc, revision],
    ),
    () => doc.getRevision() !== revision,
  );
}
