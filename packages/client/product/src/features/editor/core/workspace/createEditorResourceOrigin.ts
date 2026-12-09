import {
  createHostedCatalogScope,
  createResourceLinkContext,
  createHostedCatalogApi,
  createResourceOriginTransport,
  hostedWorkspaceCacheKey,
  subscribeHostedCatalogEvents,
  recordDocumentCacheOwner,
} from '@/features/workspace-catalog';
import { decodeHostedCatalogBootstrap } from '@repo/workspace/catalog';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { env } from '@/env';
import type { HostedDocumentRequest } from '@repo/api-contracts';
import { LocalAgentEditorRequestError } from '@/platform';
import { workspaceDbName } from '@repo/workspace';
/** Capture one exact account/session/link origin before its canonical resource is acquired. */
export function createEditorResourceOrigin(
  session: BrowserAuthSession,
  workspaceId: string,
  linkId?: string,
  baseUrl = env.VITE_API_URL,
) {
  const scope = createHostedCatalogScope({
    baseUrl,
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
  const configuration = {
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
    subscribeAccessChanges: (refresh: (reason?: 'reconnect') => void) =>
      subscribeHostedCatalogEvents(
        { baseUrl, session, signal: scope.signal },
        (event) => {
          // Establishing the feed rechecks access with the existing reconnect
          // policy; concrete authority invalidations still pause editing first.
          if (event === null) refresh('reconnect');
          else if (event.kind !== 'changed') refresh();
        },
      ),
    releaseOrigin: () => scope.destroy(),
    endpoint: transport.realtimeEndpoint(
      new URL('/realtime/workspace', baseUrl).href,
    ),
  };
  return {
    ...configuration,
    async executeAgentDocument(
      request: HostedDocumentRequest,
      signal: AbortSignal,
    ) {
      if (request.documentId !== workspaceId)
        throw new LocalAgentEditorRequestError(
          'document-access-denied',
          'The hosted document has changed.',
        );
      try {
        return 'externalOwner' in request
          ? await api.externalDocument.execute(request, { signal })
          : await api.agentDocument.execute(request, { signal });
      } catch (error) {
        signal.throwIfAborted();
        const code =
          error && typeof error === 'object' && 'code' in error
            ? error.code
            : undefined;
        const status =
          error && typeof error === 'object' && 'status' in error
            ? error.status
            : undefined;
        if (status === 409 || code === 'VERSION_CONFLICT')
          throw new LocalAgentEditorRequestError(
            'document-conflict',
            'The document changed. Read it again before writing.',
          );
        if (status === 401 || status === 403 || status === 404)
          throw new LocalAgentEditorRequestError(
            'document-access-denied',
            'The hosted document is unavailable.',
          );
        if (status === 400 || status === 422)
          throw new LocalAgentEditorRequestError(
            'document-write-rejected',
            'The server rejected this document change.',
          );
        if (status === 408 || status === 504)
          throw new LocalAgentEditorRequestError(
            'timeout',
            'The document server did not respond in time.',
          );
        if (status === 502 || status === 503 || error instanceof TypeError)
          throw new LocalAgentEditorRequestError(
            'unavailable',
            'The document server could not be reached.',
          );
        throw error;
      }
    },
    async assertCanExport() {
      try {
        const metadata = await api.catalog.workspaces.get({ workspaceId });
        scope.assertActive();
        if (!metadata.capabilities.canExport)
          throw new Error('You cannot export this file.');
      } catch (error) {
        const status =
          error && typeof error === 'object' && 'status' in error
            ? error.status
            : undefined;
        if (status !== 403 && status !== 404 && status !== 501) throw error;
        const access = await configuration.readAccess();
        if ('kind' in access && access.kind === 'legacy-realtime') return;
        throw error;
      }
    },
  };
}
