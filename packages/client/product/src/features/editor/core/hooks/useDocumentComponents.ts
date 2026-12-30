import { useMemo, useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import {
  keepUnchangedEntries,
  listDocumentComponents,
  type DocumentComponentEntry,
} from '../components/documentComponents';

/** Changes arriving faster than this (a drag, typing) are read once. */
const REFRESH_MS = 200;

/**
 * Every component of the open document, kept current while mounted. A
 * component nothing changed about keeps its entry object.
 */
export function useDocumentComponents(): readonly DocumentComponentEntry[] {
  const doc = useWorkspaceDoc();
  const source = useMemo(
    () =>
      documentSource<readonly DocumentComponentEntry[]>(doc, (previous) => {
        const next = listDocumentComponents(doc);
        return previous ? keepUnchangedEntries(previous, next) : next;
      }),
    [doc],
  );
  return useSyncExternalStore(source.subscribe, source.getSnapshot);
}

/** The page's graph version, so a preview of its content can tell it is stale. */
export function usePageRevision(pageId: string): number {
  const doc = useWorkspaceDoc();
  const source = useMemo(
    () =>
      documentSource(
        doc,
        () => doc.getPage(pageId)?.sceneGraph.getVersion() ?? 0,
      ),
    [doc, pageId],
  );
  return useSyncExternalStore(source.subscribe, source.getSnapshot);
}

/**
 * What `read` finds in the document, read again on demand after a change.
 * Owner: the mounted reader; validity: no transaction since it was read;
 * capacity: one value.
 */
function documentSource<T>(
  doc: WorkspaceDoc,
  read: (previous: T | undefined) => T,
) {
  let value: T | undefined;
  let stale = true;
  return {
    subscribe(notify: () => void) {
      // Nothing was watched while unsubscribed.
      stale = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const invalidate = () => {
        if (timer !== null) return;
        timer = setTimeout(() => {
          timer = null;
          stale = true;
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
    getSnapshot(): T {
      if (stale) {
        value = read(value);
        stale = false;
      }
      return value as T;
    },
  };
}
