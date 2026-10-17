import { useEffect } from 'react';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';
import { hostedWorkspaceCacheKey } from '../resourceLinkContext';
import { collectStaleDocumentCaches } from './collectStaleDocumentCaches';
import {
  sharedDocumentCacheRegistry,
  type DocumentCacheOwner,
} from './documentCacheRegistry';

/**
 * Collect ended sessions' document caches once per signed-in session, when the browser is idle —
 * never in the way of opening a document.
 */
export function useStaleDocumentCacheCollection(
  current: DocumentCacheOwner | null,
): void {
  const endpoint = current?.endpoint;
  const accountId = current?.accountId;
  const sessionId = current?.sessionId;
  useEffect(() => {
    if (!endpoint || !accountId || !sessionId) return;
    const registry = sharedDocumentCacheRegistry();
    if (!registry || typeof indexedDB.databases !== 'function') return;
    const owner = { endpoint, accountId, sessionId };
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      const outbox = new DocumentSyncOutbox();
      void collectStaleDocumentCaches({
        current: owner,
        registry,
        databaseNames: async () =>
          (await indexedDB.databases()).flatMap(({ name }) => (name ? [name] : [])),
        currentCacheKey: (workspaceId) =>
          hostedWorkspaceCacheKey({
            ...owner,
            resource: { kind: 'workspace', id: workspaceId },
          }),
        hasPendingForWorkspace: (workspaceId) => outbox.hasPendingForWorkspace(workspaceId),
      }).catch(() => undefined);
    };
    if (typeof requestIdleCallback === 'function') {
      const handle = requestIdleCallback(run, { timeout: 60_000 });
      return () => {
        cancelled = true;
        cancelIdleCallback(handle);
      };
    }
    const handle = setTimeout(run, 0);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [endpoint, accountId, sessionId]);
}
