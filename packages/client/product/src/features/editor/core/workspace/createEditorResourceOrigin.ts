import {
  createHostedCatalogScope,
  createResourceLinkContext,
  createHostedCatalogApi,
  createResourceOriginTransport,
  hostedWorkspaceCacheKey,
} from '@/features/workspace-catalog';
import { decodeHostedCatalogBootstrap } from '@repo/workspace/catalog';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { env } from '@/env';
import { workspaceDbName } from '@repo/workspace';
import { recordDocumentCacheOwner } from '@/features/workspace-catalog/documentCaches/documentCacheRegistry';
/** Capture one exact account/session/link origin before its canonical resource is acquired. */
export function createEditorResourceOrigin(
  session: BrowserAuthSession,
  workspaceId: string,
  linkId?: string,
) {
  const scope = createHostedCatalogScope({
    baseUrl: env.VITE_API_URL,
    session,
  });
  const links = createResourceLinkContext({ scope });
  if (linkId)
    links.remember(
      new URL(
        `/workspace/${encodeURIComponent(workspaceId)}?${new URLSearchParams({ linkId })}`,
        window.location.href,
      ).href,
    );
  const resource = { kind: 'workspace' as const, id: workspaceId };
  const captured = links.capture(resource);
  const cacheKey = hostedWorkspaceCacheKey(captured);
  recordDocumentCacheOwner(
    workspaceDbName(workspaceId, cacheKey),
    workspaceId,
    captured,
  );
  const api = createHostedCatalogApi(scope, captured);
  const transport = createResourceOriginTransport(scope, captured);
  return {
    ...transport,
    fetchDocument: transport.fetch,
    cacheKey,
    readAccess: async () => {
      try {
        return (await api.sharing.inspect({ resource })).access;
      } catch (error) {
        // Registered sharing denies unmigrated legacy targets as well as V2
        // targets. Only independent authenticated cap1 selects room authority;
        // neither this denial nor the marker grants document access.
        const status =
          error && typeof error === 'object' && 'status' in error
            ? error.status
            : undefined;
        if (status !== 403 && status !== 404 && status !== 501) throw error;
        const response = await scope.fetch(
          new URL('/rpc/catalog/bootstrap', scope.endpoint),
          { method: 'POST' },
        );
        scope.assertActive();
        if (!response.ok)
          throw Object.assign(
            new Error('Could not verify server catalog capability'),
            { status: response.status },
          );
        const raw: unknown = await response.json();
        scope.assertActive();
        if (
          !raw ||
          typeof raw !== 'object' ||
          !('capabilities' in raw) ||
          !raw.capabilities ||
          typeof raw.capabilities !== 'object' ||
          !('catalog' in raw.capabilities) ||
          raw.capabilities.catalog !== 1
        )
          throw error;
        const bootstrap = decodeHostedCatalogBootstrap(raw);
        if (bootstrap.bootstrapIds.userId !== scope.userId)
          throw new Error('Catalog account does not match the editor session');
        return { kind: 'legacy-realtime' as const };
      }
    },
    subscribeAccessChanges: (refresh: () => void) => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let sinceSeq = 0;
      const signal = AbortSignal.any([controller.signal, scope.signal]);
      const connect = async () => {
        try {
          const events = await api.catalog.events({ sinceSeq }, { signal });
          if (signal.aborted) {
            await events.return?.();
            return;
          }
          refresh();
          for await (const event of events) {
            if (signal.aborted) return;
            sinceSeq = event.seq;
            // Metadata (including thumbnails) cannot change access. Other
            // kinds may affect a team/project ancestor, so keep them global.
            if (event.kind !== 'changed') refresh();
          }
        } catch {
          /* The next connection refreshes current permission. */
        } finally {
          if (!signal.aborted)
            timer = setTimeout(() => {
              void connect();
            }, 1000);
        }
      };
      void connect();
      return () => {
        controller.abort();
        clearTimeout(timer);
      };
    },
    releaseOrigin: () => scope.destroy(),
    endpoint: transport.realtimeEndpoint(
      new URL('/realtime/workspace', env.VITE_API_URL).href,
    ),
  };
}
