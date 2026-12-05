import { useMemo, useSyncExternalStore } from 'react';
import type { PagePreviewReader, WorkspaceId } from '@repo/workspace';
import {
  catalogHoldsDocument,
  useOptionalWorkspaceCatalog,
} from '@/features/workspace-catalog';
import {
  useOptionalWorkspaceDocumentBinding,
  useWorkspaceDoc,
} from '../workspace/WorkspaceDocContext';
import { createPagePreviewUrls } from './pagePreviewUrls';

export interface PagePreviewView {
  readonly url: string;
  /** Rendered with something missing (an image that could not be read). */
  readonly incomplete: boolean;
  /** False when the record's page no longer exists in the document. */
  readonly current: boolean;
}

interface StoredPagePreview {
  readonly url: string;
  readonly incomplete: boolean;
}

type StoredPagePreviews = ReadonlyMap<string, StoredPagePreview>;

const NONE: StoredPagePreviews = new Map();

/**
 * The stored page previews of the open document, by page id, from the
 * catalog that lists it — the same catalog its dashboard card reads. Empty
 * while no catalog is ready, and for a document another catalog holds.
 */
export function usePagePreviews(
  enabled = true,
): ReadonlyMap<string, PagePreviewView> {
  const doc = useWorkspaceDoc();
  const catalog = useOptionalWorkspaceCatalog();
  const binding = useOptionalWorkspaceDocumentBinding();
  const workspaceId = (binding?.ref.workspaceId ?? doc.id) as WorkspaceId;
  const reader =
    enabled &&
    catalog &&
    (!binding || catalogHoldsDocument(catalog.origin, binding.ref))
      ? catalog.catalog.pagePreviews
      : null;
  const source = useMemo(
    () => (reader ? createPagePreviewsSource(reader, workspaceId) : null),
    [reader, workspaceId],
  );
  const stored = useSyncExternalStore(
    source?.subscribe ?? subscribeNothing,
    source?.getSnapshot ?? readNothing,
  );
  const pages = useSyncExternalStore(
    (listener) => doc.subscribePages(listener),
    () => doc.getUserPages(),
  );
  return useMemo(() => {
    const live = new Set(pages.map((page) => page.id));
    const views = new Map<string, PagePreviewView>();
    for (const [pageId, preview] of stored)
      views.set(pageId, { ...preview, current: live.has(pageId) });
    return views;
  }, [stored, pages]);
}

const subscribeNothing = () => () => {};
const readNothing = () => NONE;

/**
 * One file's records, read again whenever the catalog reports that file, with
 * their pictures as object URLs. The URLs live from the first subscriber to
 * the last; a later subscriber (StrictMode's remount) starts them afresh.
 */
function createPagePreviewsSource(
  reader: PagePreviewReader,
  workspaceId: WorkspaceId,
) {
  let snapshot: StoredPagePreviews = NONE;
  const listeners = new Set<() => void>();
  let session: { stop: () => void } | null = null;

  const publish = (next: StoredPagePreviews) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const start = () => {
    const urls = createPagePreviewUrls(reader);
    let generation = 0;
    let stopped = false;
    const refresh = async () => {
      const mine = ++generation;
      try {
        const records = await reader.list(workspaceId);
        if (stopped || mine !== generation) return;
        const loaded = await Promise.all(
          records.map(async (record) => ({
            record,
            url: await urls.load(record),
          })),
        );
        if (stopped || mine !== generation) return;
        urls.retain(new Set(records.map((record) => record.pageId)));
        const next = new Map<string, StoredPagePreview>();
        for (const { record, url } of loaded)
          if (url)
            next.set(record.pageId, { url, incomplete: record.incomplete });
        publish(next);
      } catch (error) {
        // A retired catalog or a failed read keeps the pictures already shown.
        if (!stopped) console.warn('Could not read page previews', error);
      }
    };
    const unsubscribe = reader.subscribe((changed) => {
      if (changed === workspaceId) void refresh();
    });
    void refresh();
    return {
      stop: () => {
        stopped = true;
        unsubscribe();
        urls.dispose();
        snapshot = NONE;
      },
    };
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      session ??= start();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        session?.stop();
        session = null;
      };
    },
    getSnapshot: () => snapshot,
  };
}
