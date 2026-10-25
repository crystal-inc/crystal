import {
  installPageThumbnailStore,
  openPageThumbnailStore,
} from '../../page-thumbnails/pageThumbnailStore';
import {
  createHostedCatalogApi,
  createHostedCatalogScope,
  createResourceLinkContext,
} from '@/features/workspace-catalog';
import { type BrowserAuthSession } from '@/features/auth/authSession';

import { decodeHostedCatalogBootstrap } from '@repo/workspace/catalog';
import { hostedCatalogBootstrapV2Schema } from '@repo/api-contracts';
import { createDocumentProbe } from '../connectLocalDocument';
import { createDocumentSyncRuntime } from './documentSyncRuntime';
import {
  DocumentSyncCoordinator,
  createDocumentSyncHttp,
} from './documentSyncCoordinator';
import {
  DocumentSyncOutbox,
  DocumentOriginBlockedError,
  type OutboxRecord,
  type DocumentSyncOrigin,
} from './outbox';
import { createTusTransport } from './tusTransport';
import { installWorkspaceImageStoreProvider } from '@repo/workspace';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';
import { openDocumentImageCache } from '@/features/document-images/documentImageCache';
import {
  installSceneMirrorStore,
  openSceneMirrorStore,
} from '@/features/editor/core/render-mirror/sceneMirrorStore';
import { createDocumentImageStores } from '@/features/document-images/documentImageStores';

/** Route-independent origin capture; only historical recovery consults catalog capability. */
export function createHostedDocumentSyncAuthority(
  input: Parameters<typeof createHostedCatalogScope>[0],
) {
  const scope = createHostedCatalogScope(input);
  const links = createResourceLinkContext({ scope });
  let legacyAllowed = false;
  const assertOrigin = (record: OutboxRecord) => {
    try {
      scope.assertActive();
    } catch {
      throw new DocumentOriginBlockedError(
        record.workspaceId,
        'session-changed',
      );
    }
    if (
      record.accountId !== scope.userId ||
      (record.origin && record.origin.sessionId !== scope.sessionId)
    )
      throw new DocumentOriginBlockedError(
        record.workspaceId,
        'session-changed',
      );
    if (record.origin && record.origin.endpoint !== scope.endpoint)
      throw new DocumentOriginBlockedError(
        record.workspaceId,
        'endpoint-changed',
      );
    if (!record.origin && !legacyAllowed)
      throw new DocumentOriginBlockedError(
        record.workspaceId,
        'missing-origin',
      );
  };
  return {
    scope,
    assertOrigin,
    captureOrigin(workspaceId: string): DocumentSyncOrigin {
      const origin = links.capture({ kind: 'workspace', id: workspaceId });
      return Object.freeze({
        endpoint: origin.endpoint,
        sessionId: origin.sessionId,
        ...(origin.linkId ? { linkId: origin.linkId } : {}),
      });
    },
    async authorizeOrigin(
      record: OutboxRecord,
    ): Promise<Record<string, string>> {
      scope.assertActive();
      if (!record.origin && !legacyAllowed) {
        try {
          const response = await scope.fetch(
            new URL('/rpc/catalog/bootstrap', scope.endpoint),
            { method: 'POST' },
          );
          if (!response.ok) throw new Error('Catalog capability unavailable.');
          const raw: unknown = await response.json();
          scope.assertActive();
          if (
            raw &&
            typeof raw === 'object' &&
            'capabilities' in raw &&
            raw.capabilities &&
            typeof raw.capabilities === 'object' &&
            'catalog' in raw.capabilities &&
            raw.capabilities.catalog === 1
          ) {
            const legacy = decodeHostedCatalogBootstrap(raw);
            if (legacy.bootstrapIds.userId !== scope.userId)
              throw new Error('Foreign legacy catalog.');
            legacyAllowed = true;
          } else hostedCatalogBootstrapV2Schema.parse(raw);
        } catch {
          throw new DocumentOriginBlockedError(
            record.workspaceId,
            'catalog-unavailable',
          );
        }
      }
      assertOrigin(record);
      return record.origin?.linkId
        ? { 'x-crystal-resource-link': record.origin.linkId }
        : {};
    },
  };
}

export function createLocalDocumentSync(input: {
  baseUrl: string;
  session: BrowserAuthSession;
}) {
  const origin = createHostedDocumentSyncAuthority(input);
  const { scope } = origin;
  const principal = () => {
    const snapshot = input.session.getSnapshot();
    return snapshot.status === 'authenticated' ? snapshot.principal : null;
  };
  const authority = {
    baseUrl: input.baseUrl,
    session: scope.session,
    getAccountId: () => principal()?.userId ?? null,
  };
  const tus = createTusTransport({
    ...authority,
    getSessionId: () => principal()?.sessionId ?? null,
  });
  const runtime = createDocumentSyncRuntime({
    session: scope.session,
    captureOrigin: origin.captureOrigin,
    probe: createDocumentProbe({
      ...authority,
      captureHeaders: (workspaceId): Record<string, string> => {
        const captured = origin.captureOrigin(workspaceId);
        return captured.linkId
          ? { 'x-crystal-resource-link': captured.linkId }
          : {};
      },
    }),
    createCoordinator: (onReceipt, onBlocked) =>
      new DocumentSyncCoordinator({
        ...createDocumentSyncHttp({
          ...authority,
          authorizeOrigin: origin.authorizeOrigin,
          assertOrigin: origin.assertOrigin,
        }),
        getAccountId: authority.getAccountId,
        outbox: new DocumentSyncOutbox(),
        transport: {
          upload: async (record, signal) => {
            await origin.authorizeOrigin(record);
            return tus.upload(record, signal);
          },
        },
        onReceipt,
        onBlocked,
        authorizeRecovery: async (record) => {
          // Validate identity before constructing a client with this operation's exact origin.
          await origin.authorizeOrigin(record);
          if (!record.origin)
            throw new DocumentOriginBlockedError(
              record.workspaceId,
              'missing-origin',
            );
          const api = createHostedCatalogApi(scope, {
            endpoint: record.origin.endpoint,
            accountId: record.accountId,
            sessionId: record.origin.sessionId,
            resource: { kind: 'workspace', id: record.workspaceId },
            ...(record.origin.linkId ? { linkId: record.origin.linkId } : {}),
          });
          const access = await api.sharing.inspect({
            resource: { kind: 'workspace', id: record.workspaceId },
          });
          origin.assertOrigin(record);
          if (!access.access.capabilities.canEdit)
            throw Object.assign(
              new Error('Edit access is required to sync these saved changes.'),
              { status: 403 },
            );
        },
      }),
  });
  const linkHeaders = (workspaceId: string): Record<string, string> => {
    const captured = origin.captureOrigin(workspaceId);
    return captured.linkId
      ? { 'x-crystal-resource-link': captured.linkId }
      : {};
  };
  return {
    ...runtime,
    start() {
      const stop = runtime.start();
      const accountId = authority.getAccountId();
      // Images live beside this account's sync: they are published by its
      // outbox, ahead of every update that names them.
      const images =
        accountId === null
          ? null
          : createDocumentImageStores({
              baseUrl: input.baseUrl,
              fetch: createAuthorizedFetch(scope.session),
              originHeaders: linkHeaders,
              cache: openDocumentImageCache({ accountId }),
              enqueue: (workspaceId, key, bytes) =>
                runtime.enqueueImage
                  ? runtime.enqueueImage(workspaceId, key, bytes)
                  : Promise.reject(new Error('Image upload is unavailable.')),
              onEnqueueError: (error) =>
                console.warn('Could not queue a document image', error),
            });
      if (images) installWorkspaceImageStoreProvider(images.provider);
      // This account's last picture of each file it opened on this device.
      const uninstallMirrors =
        accountId === null
          ? null
          : installSceneMirrorStore(openSceneMirrorStore({ accountId }));
      // And its pictures of those files' pages, for the split picker.
      const uninstallThumbnails =
        accountId === null
          ? null
          : installPageThumbnailStore(openPageThumbnailStore({ accountId }));
      return () => {
        uninstallMirrors?.();
        uninstallThumbnails?.();
        if (images) {
          installWorkspaceImageStoreProvider(null);
          images.dispose();
        }
        stop();
        scope.destroy();
      };
    },
  };
}
