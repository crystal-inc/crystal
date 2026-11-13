import { useMemo, useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import {
  listDocumentComponents,
  type DocumentComponentEntry,
} from '../components/documentComponents';

/** Changes arriving faster than this (a drag, typing) refresh the list once. */
const REFRESH_MS = 200;

/** Every component of the open document, kept current while mounted. */
export function useDocumentComponents(): readonly DocumentComponentEntry[] {
  const doc = useWorkspaceDoc();
  const source = useMemo(() => documentComponentsSource(doc), [doc]);
  return useSyncExternalStore(source.subscribe, source.getSnapshot);
}

/**
 * The list, rebuilt on demand after a document change. Owner: the mounted
 * panel; validity: no transaction since it was built; capacity: one list.
 */
function documentComponentsSource(doc: WorkspaceDoc) {
  let snapshot: DocumentComponentEntry[] | null = null;
  return {
    subscribe(notify: () => void) {
      // Nothing was watched while unsubscribed.
      snapshot = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const invalidate = () => {
        if (timer !== null) return;
        timer = setTimeout(() => {
          timer = null;
          snapshot = null;
          notify();
        }, REFRESH_MS);
      };
      const stopRevision = doc.subscribeRevision(invalidate);
      const stopIndex =
        doc.componentRegistry.subscribeComponentIndex(invalidate);
      return () => {
        stopRevision();
        stopIndex();
        if (timer !== null) clearTimeout(timer);
      };
    },
    getSnapshot() {
      return (snapshot ??= listDocumentComponents(doc));
    },
  };
}
