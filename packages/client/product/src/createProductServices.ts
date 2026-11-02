import { agentTurnIdFromModelInputId } from '@repo/api-contracts';
import type { DocumentSyncRuntime } from './features/editor/core/workspace/documentSync/documentSyncRuntime';
import { flushRetainedLocalCatalogs } from '@repo/workspace';
import { getClientHost } from './platform';
import {
  createPendingLocalRecovery,
  type PendingRecoveryPart,
} from './features/local-library/pendingLocalRecovery';
import { LocalLibraryOpenError } from './features/local-library/localLibraryOpenError';
import {
  createHostedCatalogScope,
  createResourceLinkContext,
  createHostedCatalogApi,
  openHostedWorkspaceCatalog,
  type HostedCatalogRuntime,
  type HostedCatalogScope,
} from './features/workspace-catalog';
import {
  configureWorkspaceBackend,
  createLocalWorkspaceCatalog,
  getLocalWorkspaceCatalogBinding,
  type WorkspaceCatalog,
} from '@repo/workspace';
import type { ProductAuthService, ProductServices } from './composition';
import type { ProductRuntimeContext } from './features/product-access/ProductAccessProvider';
import { ProductCapabilityUnavailableError } from './features/product-access/useProductAccess';
import { createWorkspaceDocumentService } from './features/workspace-runtime/workspaceDocumentService';
import { getWorkspaceDocumentRef } from './features/workspace-runtime/workspaceDocumentReferences';
import { getCurrentDoc } from './features/editor/core/engine/currentDoc';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createWorkspacePreviewSource } from './features/workspace-preview/generation/workspacePreviewSource';
import { createAiExecutionService } from './features/ai-agent/aiExecutionService';
import { createAgentSessionService } from './features/agent/application/agentSessionService';
import { createAccountApiClient } from './shared/api/client';
import {
  type LocalLibraryIdentityStore,
  type LocalAiHost,
  type LocalLibraryHost,
} from './platform';
import { flushPendingImports } from '@repo/workspace/operations';
import {
  browserAuthSession,
  type BrowserAuthSession,
} from './features/auth/authSession';
import { passwordAuthApi } from './features/auth/api/passwordAuthApi';
import { env } from './env';
import { createLocalDocumentSync } from './features/editor/core/workspace/documentSync/createLocalDocumentSync';
import type { CatalogSelection } from './navigation/workspaceRoutes';
import type { WorkspaceOrigin } from '@repo/workspace';
import {
  openSceneMirrorStore,
  installSceneMirrorStore,
} from './features/editor/core/render-mirror/sceneMirrorStore';
export const productAuth: ProductAuthService = {
  session: browserAuthSession,
  api: passwordAuthApi,
};
export function createProductServices(options: {
  context: ProductRuntimeContext;
  session?: BrowserAuthSession;
  localLibraryHost?: LocalLibraryHost;
  localLibraryIdentity?: LocalLibraryIdentityStore;
  localHost?: () => LocalAiHost | undefined;
}): ProductServices {
  const documentStore = env.VITE_DOCUMENT_STORE ?? 'yjs';
  configureWorkspaceBackend(documentStore);
  const { context, localLibraryHost } = options;
  const session = options.session ?? browserAuthSession;
  const accountId =
    context.kind === 'online' ? context.access.userId : context.accountId;
  const full = context.kind === 'online' && context.access.edition === 'pro';
  // Derived opening pictures remain local; Full keeps main's sync-owned store.
  const releaseMirror = !full
    ? installSceneMirrorStore(openSceneMirrorStore({ accountId }))
    : undefined;
  const lifetime = new AbortController();
  const assertActive = () => {
    lifetime.signal.throwIfAborted();
    if (context.kind === 'online') {
      const current = session.getSnapshot();
      if (
        current.status !== 'authenticated' ||
        current.principal.userId !== accountId
      )
        throw new Error('Product account changed');
    }
  };
  const assertFull = () => {
    assertActive();
    if (!full) throw new ProductCapabilityUnavailableError();
  };
  let primary: Extract<WorkspaceOrigin, { kind: 'local' }> | undefined =
    context.kind === 'local-library'
      ? { kind: 'local', accountId, libraryId: context.libraryId }
      : undefined;
  let currentDocumentSync: DocumentSyncRuntime | null = null;
  let stopDocumentSync: (() => void) | undefined;
  const documents = createWorkspaceDocumentService({
    getDocumentSync: () => currentDocumentSync,
    session: context.kind === 'online' ? session : undefined,
    apiUrl: env.VITE_API_URL,
    localLibrary: localLibraryHost,
    assertHosted: assertFull,
    ...(!full
      ? {
          getDefaultOrigin: () => {
            assertActive();
            if (!primary) throw new Error('Local library is not open');
            return primary;
          },
        }
      : {}),
  });
  const nativeLibraries = new Set<string>();
  const nativeCatalogClosers = new Set<() => Promise<void>>();
  const catalogRecovery = new Set<() => Promise<PendingRecoveryPart>>();
  const drainLocal = async () => {
    await documents.flush();
    await Promise.all(
      [...nativeLibraries].map(async (id) => {
        await flushPendingImports(id);
        await flushRetainedLocalCatalogs(id);
      }),
    );
    await Promise.all([...nativeCatalogClosers].map((close) => close()));
  };
  const hosted = new WeakMap<WorkspaceCatalog, HostedCatalogRuntime>();
  const createNativeCatalog = async (
    signal?: AbortSignal,
    libraryId?: string,
  ) => {
    assertActive();
    if (!localLibraryHost)
      throw new Error('Local files require the macOS app.');
    if (
      !libraryId &&
      context.kind === 'online' &&
      options.localLibraryIdentity
    ) {
      const remembered = await options.localLibraryIdentity.read();
      signal?.throwIfAborted();
      assertActive();
      if (remembered && remembered.accountId !== accountId)
        throw new Error('Remembered local library belongs to another account');
      libraryId = remembered?.libraryId;
    }
    const library = await localLibraryHost
      .open(accountId, libraryId)
      .catch((error) => {
        if (libraryId)
          throw new LocalLibraryOpenError(
            { kind: 'local', accountId, libraryId },
            error,
          );
        throw error;
      });
    if (
      library.accountId !== accountId ||
      (libraryId && library.libraryId !== libraryId)
    ) {
      await library.close();
      throw new Error('Local library selection does not match its owner');
    }
    nativeLibraries.add(library.libraryId);
    let catalog: WorkspaceCatalog | undefined;
    try {
      signal?.throwIfAborted();
      assertActive();
      const origin = {
        kind: 'local' as const,
        accountId,
        libraryId: library.libraryId,
      };
      catalog = await createLocalWorkspaceCatalog({
        storage: library.storage,
        values: library.values,
        acquireDocument: async (workspaceId) => {
          const lease = await localLibraryHost.open(
            accountId,
            library.libraryId,
          );
          return {
            storage: lease.storage.forDocument(workspaceId),
            values: lease.values,
            close: () => lease.close(),
          };
        },
        releaseStorage: () => library.close(),
        origin,
        bootstrapUserId: accountId,
        seedWorkspace: false,
      });
      signal?.throwIfAborted();
      assertActive();
      if (context.kind === 'online') {
        await options.localLibraryIdentity?.remember({
          version: 1,
          accountId,
          libraryId: library.libraryId,
          verifiedAt: Date.now(),
        });
        signal?.throwIfAborted();
        assertActive();
      }
      primary ??= origin;
      const destroy = catalog.destroy.bind(catalog);
      const binding = getLocalWorkspaceCatalogBinding(catalog)!;
      const capture = async (): Promise<PendingRecoveryPart> => {
        const snapshot = await binding.captureRecovery();
        return {
          kind: 'catalog',
          accountId,
          libraryId: library.libraryId,
          ...snapshot,
        };
      };
      catalogRecovery.add(capture);
      let closing: Promise<void> | undefined;
      const close = () =>
        (closing ??= (async () => {
          await flushPendingImports(library.libraryId);
          await binding.flush();
          await destroy();
          nativeCatalogClosers.delete(close);
          catalogRecovery.delete(capture);
        })().catch((error) => {
          closing = undefined;
          throw error;
        }));
      nativeCatalogClosers.add(close);
      catalog.destroy = close;
      return catalog;
    } catch (error) {
      await catalog?.destroy();
      await library.close();
      throw error;
    }
  };
  const createConfiguredWorkspaceCatalog = async (
    signal?: AbortSignal,
    selection?: CatalogSelection,
  ) => {
    assertActive();
    if (selection?.kind === 'unavailable')
      throw new Error('Local library address is unavailable');
    if (selection?.kind === 'local')
      return createNativeCatalog(signal, selection.libraryId);
    if (!full)
      return createNativeCatalog(
        signal,
        context.kind === 'local-library' ? context.libraryId : undefined,
      );
    assertFull();
    // Full creation and editor access share the authenticated server catalog.
    const opened = await openHostedWorkspaceCatalog({
      baseUrl: env.VITE_API_URL,
      session,
      signal,
    });
    hosted.set(opened.catalog, opened.runtime);
    return opened.catalog;
  };
  const queryOptions = {
    networkMode: 'always',
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  } as const;
  const mutationOptions = { networkMode: 'always', retry: false } as const;
  const common: ProductServices = {
    documents,
    workspaceCatalog: {
      createWorkspaceCatalog: createConfiguredWorkspaceCatalog,
      getHostedRuntime: (catalog) => hosted.get(catalog),
      queryOptions,
      mutationOptions,
    },
    workspacePreview: {
      createRenderer: createWorkspacePreviewRenderer,
      createSource: createWorkspacePreviewSource,
      queryOptions,
      mutationOptions,
    },
    async exportRecovery() {
      const parts: PendingRecoveryPart[] = [];
      for (const { doc, ref } of (await documents.localRecoveryDocuments?.()) ??
        [])
        if (ref.origin.kind === 'local' && ref.origin.accountId === accountId)
          parts.push({
            kind: 'document',
            accountId,
            libraryId: ref.origin.libraryId,
            workspaceId: ref.workspaceId,
            update: (await doc.captureEmbeddedSnapshot()).update,
          });
      for (const capture of catalogRecovery) parts.push(await capture());
      const bytes = await createPendingLocalRecovery(parts);
      if (
        (await getClientHost().files.save(
          bytes,
          'Pending local changes.crystal-pending-recovery',
          'application/x-crystal-pending-recovery',
        )) === 'failed'
      )
        throw Error('Recovery copy could not be written');
    },
    async dispose() {
      lifetime.abort(new ProductCapabilityUnavailableError());
      stopDocumentSync?.();
      await drainLocal();
      releaseMirror?.();
    },
  };
  if (!full) return common;
  const api = createAccountApiClient({
    session,
    userId: accountId,
    beforeSend: assertFull,
  });
  let agentOrigin:
    | { scope: HostedCatalogScope; signal: AbortSignal }
    | undefined;
  const captureAgentRequest = (documentId?: string) => {
    assertFull();
    const doc = getCurrentDoc();
    if (
      documentId &&
      doc?.id === documentId &&
      getWorkspaceDocumentRef(doc)?.origin.kind === 'local'
    )
      throw new ProductCapabilityUnavailableError();
    try {
      agentOrigin?.scope.assertActive();
    } catch {
      agentOrigin?.scope.destroy();
      agentOrigin = undefined;
    }
    if (!agentOrigin) {
      const scope = createHostedCatalogScope({
        baseUrl: env.VITE_API_URL,
        session,
      });
      agentOrigin = {
        scope,
        signal: AbortSignal.any([scope.signal, lifetime.signal]),
      };
    }
    const { scope, signal } = agentOrigin;
    const origin = documentId
      ? createResourceLinkContext({ scope }).capture({
          kind: 'workspace',
          id: documentId,
        })
      : undefined;
    return {
      api: createHostedCatalogApi(scope, origin),
      // Share only identical captured access contexts; never log this in-memory key.
      eventScope: JSON.stringify([
        scope.endpoint,
        scope.userId,
        scope.sessionId,
        origin?.resource.kind ?? null,
        origin?.resource.id ?? null,
        origin?.linkId ?? null,
      ]),
      getAuthorization: async () => {
        assertFull();
        const proof = await session.getRequestAuthorization();
        assertFull();
        return proof;
      },
      signal,
    };
  };
  const aiExecution = createAiExecutionService({
    localHost: options.localHost,
    beforeAssignment: (assignment) => {
      if (
        assignment.settlementOnly ||
        assignment.command.kind !== 'session.run-turn'
      )
        return true;
      const turnId = agentTurnIdFromModelInputId(
        assignment.command.turn.requestId,
      );
      return turnId === null || !agent.isStopping(turnId);
    },
    session,
    api,
  });
  const agent = createAgentSessionService({
    captureRequest: captureAgentRequest,
    localFiles: () => options.localHost?.()?.localFile,
    api,
    connectDevice: () => {
      assertFull();
      return aiExecution.connectDevice();
    },
    discoverDeviceModels: () => {
      assertFull();
      return aiExecution.discoverDeviceModels();
    },
    retryDeviceConnection: () => {
      assertFull();
      return aiExecution.retryDeviceConnection();
    },
    getDeviceConnectionStatus: () => aiExecution.getConnectionStatus(),
    subscribeDeviceConnectionStatus: (listener) =>
      aiExecution.subscribeConnectionStatus(listener),
    subscribeDeviceConnected: (listener) =>
      aiExecution.subscribeConnected(listener),
    uploadBaseUrl: env.VITE_API_URL,
    getAuthorization: async () => {
      assertFull();
      return session.getRequestAuthorization();
    },
  });
  return {
    ...common,
    aiExecution,
    agent,
    createDocumentSync:
      env.VITE_LOCAL_DOCUMENT_CONNECTION === 'true' && documentStore === 'yjs'
        ? (current) => {
            assertFull();
            const runtime = createLocalDocumentSync({
              baseUrl: env.VITE_API_URL,
              session: current,
            });
            const start = runtime.start.bind(runtime);
            runtime.start = () => {
              assertFull();
              if (currentDocumentSync)
                throw new Error('Application document sync is already started');
              const stop = start();
              currentDocumentSync = runtime;
              const release = () => {
                if (currentDocumentSync === runtime) currentDocumentSync = null;
                if (stopDocumentSync === release) stopDocumentSync = undefined;
                stop();
              };
              stopDocumentSync = release;
              return release;
            };
            return runtime;
          }
        : undefined,
    async dispose() {
      lifetime.abort(new ProductCapabilityUnavailableError());
      stopDocumentSync?.();
      agentOrigin?.scope.destroy();
      agent.dispose();
      await aiExecution.dispose();
      await drainLocal();
    },
  };
}
