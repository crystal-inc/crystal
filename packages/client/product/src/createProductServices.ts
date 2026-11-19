import type { QueryClient } from '@tanstack/react-query';
import { AGENT_ANALYTICS_HEADER, agentTurnIdFromModelInputId } from '@repo/api-contracts';
import { captureAgentAnalyticsOrigin } from './features/product-analytics/core/productAnalytics';
import { syncLocalAgentAnalytics } from './features/agent/local/syncLocalAgentAnalytics';
import { createLocalAgentUpload } from '@/features/agent/local/uploadLocalAgentBytes';
import type { DocumentSyncRuntime } from './features/editor/core/workspace/documentSync/documentSyncRuntime';
import { flushRetainedLocalCatalogs } from '@repo/workspace';
import { getClientHost, LocalAgentEditorRequestError } from './platform';
import { importCodeViews } from './features/editor/core/browser/importCodeViews';
import { mainCanvasSession } from './features/editor/core/workspace/currentMainCanvasSession';
import {
  createPendingLocalRecovery,
  type PendingRecoveryPart,
} from './features/local-library/pendingLocalRecovery';
import {
  ForeignLocalLibraryError,
  LocalLibraryOpenError,
  isForeignLibraryFailure,
} from './features/local-library/localLibraryOpenError';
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
import {
  getWorkspaceDocumentRef,
  getWorkspaceOriginKind,
} from './features/workspace-runtime/workspaceDocumentReferences';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createWorkspacePreviewSource } from './features/workspace-preview/generation/workspacePreviewSource';
import {
  createAiExecutionService,
  LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC,
} from './features/ai-agent/aiExecutionService';
import {
  createAgentSessionService,
  type AgentRequestCapture,
} from './features/agent/application/agentSessionService';
import {
  createLocalAgentClient,
  localAgentProcedure,
} from './features/agent/local/localAgentClient';
import { createLocalImageSearchBridge } from './features/agent/local/localImageSearchBridge';
import { createLeasedLocalAgentHost } from './features/agent/local/leasedLocalAgentHost';
import {
  hostedAgentLibraryId,
  localAgentDocuments,
} from './features/agent/local/localAgentDocuments';
import { helperPrincipalLeaseFor } from './features/agent/local/helperPrincipalLease';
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
/** An agent request named a document whose origin (local or hosted) is not known yet. */
/** Agent procedures that read or write their document, so need its replica in the helper. */
const LOCAL_AGENT_DOCUMENT_PROCEDURES: ReadonlySet<string> = new Set([
  'createSession',
  'listSessions',
  'sendMessage',
  'events',
  'eventsMany',
]);
export class AgentDocumentOriginUnknownError extends Error {
  readonly code = 'AGENT_DOCUMENT_ORIGIN_UNKNOWN';
  constructor() {
    super('The document is not open yet.');
    this.name = 'AgentDocumentOriginUnknownError';
  }
}
export const productAuth: ProductAuthService = {
  session: browserAuthSession,
  api: passwordAuthApi,
};
export function createProductServices(options: {
  queryClient?: QueryClient;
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
  // The on-device design agent (macOS): every local document's AI runs there, for Free
  // and Pro alike. The helper refuses agent work until this account is its principal,
  // and the Pro device connection must not unbind it while the agent is in use.
  // The principal is process-wide, so its lease is the installed host's: a replaced
  // services instance disposing late can never unbind the account that replaced it.
  const clientHost = getClientHost();
  const localAgentHost = clientHost.localAgent;
  const principals = helperPrincipalLeaseFor(clientHost);
  const installedLocalHost = () => {
    assertActive();
    return clientHost.localAi;
  };
  const localDevice = ():
    | Pick<LocalAiHost, 'deviceId' | 'localFile'>
    | undefined => {
    const host = installedLocalHost();
    if (!host) return undefined;
    return {
      async deviceId() {
        assertActive();
        const id = await host.deviceId();
        assertActive();
        return id;
      },
      localFile:
        host.localFile &&
        (async (request) => {
          assertActive();
          const file = await host.localFile!(request);
          assertActive();
          return file;
        }),
    };
  };
  const assertLocalWorkspaceActive = (documentId: string) => {
    assertActive();
    const status = localAgentDocuments.status(documentId);
    if (status === 'unavailable' || status === 'detached')
      throw new LocalAgentEditorRequestError(
        'unavailable',
        'the local document is not open in the editor',
      );
  };
  const leasedLocalAgent =
    localAgentHost &&
    createLeasedLocalAgentHost({
      host: localAgentHost,
      lease: principals,
      principalId: accountId,
      assertActive,
      documentSignal(request) {
        try {
          if (!request.libraryId) throw new Error('Missing library');
          const captured = localAgentDocuments.capture(
            request.documentId,
            accountId,
            request.libraryId,
          );
          captured.assertActive();
          return captured.signal;
        } catch {
          throw new LocalAgentEditorRequestError(
            'unavailable',
            'The local document is no longer open in this library.',
          );
        }
      },
      imageSearch: createLocalImageSearchBridge({
        api: createAccountApiClient({
          session,
          userId: accountId,
          beforeSend: assertActive,
        }),
        assertActive,
        hasLocalDocument: (documentId) => {
          const status = localAgentDocuments.status(documentId);
          return status !== 'unavailable' && status !== 'detached';
        },
        signal: lifetime.signal,
      }),
      async browser(request, signal) {
        assertLocalWorkspaceActive(request.documentId);
        const active = AbortSignal.any([lifetime.signal, signal]);
        active.throwIfAborted();
        if (request.input.action === 'import_views') {
          const canvas = mainCanvasSession.read()?.session;
          const ref = canvas && getWorkspaceDocumentRef(canvas.document);
          const origin = ref?.origin;
          const libraryId = origin?.kind === 'hosted'
            ? hostedAgentLibraryId(origin.endpoint)
            : origin?.libraryId;
          if (
            !canvas ||
            ref?.workspaceId !== request.documentId ||
            origin?.accountId !== accountId ||
            libraryId !== request.libraryId
          )
            throw new LocalAgentEditorRequestError(
              'unavailable',
              'Open the destination canvas in the desktop editor before importing.',
            );
          return {
            op: 'browser',
            execution: {
              result: {
                importedViews: await importCodeViews(
                  request.input.views,
                  clientHost.browser ?? {},
                  canvas,
                  active,
                  request.operationId,
                ),
              },
            },
          };
        }
        const ai = installedLocalHost();
        if (!ai?.executeBrowserWorkspace)
          throw new LocalAgentEditorRequestError(
            'unavailable',
            'Native workspace browsing is unavailable.',
          );
        const execution = await ai.executeBrowserWorkspace(
          request.documentId,
          accountId,
          request.input,
          request.operationId,
          active,
        );
        active.throwIfAborted();
        assertLocalWorkspaceActive(request.documentId);
        return { op: 'browser', execution };
      },
      async projectPreview(request, signal) {
        assertLocalWorkspaceActive(request.documentId);
        const ai = installedLocalHost();
        if (!ai?.openCodeProjectPreview)
          throw new LocalAgentEditorRequestError(
            'unavailable',
            'Native project previews are unavailable.',
          );
        const active = AbortSignal.any([lifetime.signal, signal]);
        active.throwIfAborted();
        await ai.openCodeProjectPreview(
          request.documentId,
          accountId,
          request.project,
          active,
        );
        active.throwIfAborted();
        assertLocalWorkspaceActive(request.documentId);
        return { op: 'project-preview', opened: true };
      },
    });
  const localAgent = leasedLocalAgent?.host;
  const releaseLocalAgent = async () => {
    if (localAgent) await localAgentDocuments.closeForHost(localAgent);
    await leasedLocalAgent?.release();
  };
  /**
   * A request for one document on the device agent. A procedure that reads or writes the
   * document waits until its replica is mirrored into the helper (and keeps it mirrored),
   * so it never reaches the helper first and fails as an unknown document.
   */
  const localAgentRequests = new WeakMap<
    AbortSignal,
    { request: AgentRequestCapture; owner: AbortSignal }
  >();
  const localAgentRequestFor = (
    documentId: string | undefined,
    libraryId?: string,
    owner = lifetime.signal,
  ): AgentRequestCapture | undefined => {
    if (!localAgent) return undefined;
    let captured: ReturnType<typeof localAgentDocuments.capture> | undefined;
    if (documentId) {
      try {
        captured = localAgentDocuments.capture(
          documentId,
          accountId,
          libraryId,
        );
      } catch {
        /* Metadata discovery is account-scoped, even before a document opens. */
      }
    }
    const existing = captured && localAgentRequests.get(captured.signal);
    if (existing?.owner === owner) return existing.request;
    const signal = captured ? AbortSignal.any([owner, captured.signal]) : owner;
    const scoped = {
      async fetch(request: Request) {
        assertActive();
        signal.throwIfAborted();
        captured?.assertActive();
        const next = new Request(request, {
          signal: AbortSignal.any([request.signal, signal]),
        });
        if (localAgentProcedure(request) !== 'listModels') {
          if (!captured) throw new ProductCapabilityUnavailableError();
          next.headers.set('x-crystal-local-library', captured.libraryId);
        }
        if (localAgentProcedure(request) === 'sendMessage') {
          const analytics = await captureAgentAnalyticsOrigin(accountId, getWorkspaceOriginKind(documentId ?? '') === 'hosted' ? 'hosted' : 'local');
          if (analytics) next.headers.set(AGENT_ANALYTICS_HEADER, JSON.stringify(analytics));
        }
        return localAgent.fetch(next);
      },
    };
    const request: AgentRequestCapture = {
      api: {
        agent: createLocalAgentClient(scoped, async (request) => {
          captured?.assertActive();
          if (localAgentProcedure(request) !== 'listModels' && !captured)
            throw new ProductCapabilityUnavailableError();
          if (
            documentId &&
            LOCAL_AGENT_DOCUMENT_PROCEDURES.has(localAgentProcedure(request))
          )
            await localAgentDocuments.whenReady(
              documentId,
              AbortSignal.any([request.signal, signal]),
            );
          captured?.assertActive();
        }).agent,
      },
      getAuthorization: async () => ({
        credential: '',
        credentials: 'omit',
        headers: {},
      }),
      signal,
      onDevice: true,
      upload: createLocalAgentUpload(scoped),
      uploadBaseUrl: 'http://local-agent',
    };
    // Repeated captures of this exact registration share one cancellation owner and event source.
    if (captured) localAgentRequests.set(captured.signal, { request, owner });
    return request;
  };
  const localAgentRequest = localAgentRequestFor(undefined);
  let currentDocumentSync: DocumentSyncRuntime | null = null;
  let stopDocumentSync: (() => void) | undefined;
  const documents = createWorkspaceDocumentService({
    getDocumentSync: () => currentDocumentSync,
    session: context.kind === 'online' ? session : undefined,
    apiUrl: env.VITE_API_URL,
    localLibrary: localLibraryHost,
    localAgent,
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
  const agentAnalyticsLibraries = new Set<string>();
  if (full && localAgent) agentAnalyticsLibraries.add(hostedAgentLibraryId(env.VITE_API_URL));
  const scheduleAgentAnalytics = localAgent && env.VITE_ANALYTICS_MODE === 'remote'
    ? syncLocalAgentAnalytics({
        accountId,
        host: localAgent,
        api: createAccountApiClient({ session, userId: accountId }).productAnalytics,
        signal: lifetime.signal,
        libraries: agentAnalyticsLibraries,
        isAuthenticated() {
          const snapshot = session.getSnapshot();
          return snapshot.status === 'authenticated' && snapshot.principal.userId === accountId;
        },
      })
    : undefined;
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
    const explicitlySelected = libraryId !== undefined;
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
      // Another account's remembered library is simply not this account's: the
      // host opens this account's own primary library instead.
      if (remembered?.accountId === accountId) libraryId = remembered.libraryId;
    }
    const library = await localLibraryHost
      .open(accountId, libraryId)
      .catch(async (error) => {
        // A remembered identity is a hint, not an address the user selected.
        // If native ownership rejects it, ask native for this account's primary.
        if (
          !explicitlySelected &&
          libraryId &&
          isForeignLibraryFailure(error)
        ) {
          signal?.throwIfAborted();
          assertActive();
          libraryId = undefined;
          return localLibraryHost.open(accountId);
        }
        if (isForeignLibraryFailure(error))
          throw new ForeignLocalLibraryError(error);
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
    agentAnalyticsLibraries.add(library.libraryId);
    scheduleAgentAnalytics?.();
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
  if (!full) {
    if (!localAgentRequest) return common;
    // Free: the agent exists only on this device, for local documents. Nothing here
    // reaches the hosted API; attachments use the helper transport.
    const agent = createAgentSessionService({
      queryClient: options.queryClient,
      draftAccountId: accountId,
      captureRequest: (documentId, libraryId) => {
        assertActive();
        if (documentId && getWorkspaceOriginKind(documentId) === 'hosted')
          throw new ProductCapabilityUnavailableError();
        return localAgentRequestFor(documentId, libraryId)!;
      },
      api: localAgentRequest.api,
      localDevice,
      attachmentsAvailable: () => true,
      connectDevice: async () => ({
        kind: 'unavailable',
        diagnostic: LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC,
      }),
      uploadBaseUrl: '',
      getAuthorization: localAgentRequest.getAuthorization,
    });
    return {
      ...common,
      agent,
      async dispose() {
        lifetime.abort(new ProductCapabilityUnavailableError());
        agent.dispose(lifetime.signal.reason);
        await releaseLocalAgent();
        await common.dispose?.();
      },
    };
  }
  const api = createAccountApiClient({
    session,
    userId: accountId,
    beforeSend: assertFull,
  });
  let agentOrigin:
    | { scope: HostedCatalogScope; signal: AbortSignal }
    | undefined;
  const captureAgentRequest = (documentId?: string, libraryId?: string) => {
    assertFull();
    if (documentId) {
      // Route by the document's own origin, never by which document is current: a
      // document not proven hosted must not fall through to the server.
      const origin = getWorkspaceOriginKind(documentId);
      if (origin === 'local') {
        const request = localAgentRequestFor(documentId, libraryId);
        if (request) return request;
        throw new ProductCapabilityUnavailableError();
      }
      if (origin !== 'hosted') throw new AgentDocumentOriginUnknownError();
    }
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
      api: createHostedCatalogApi(scope, origin, undefined, async () => {
        const analytics = await captureAgentAnalyticsOrigin(accountId, 'hosted');
        return analytics && JSON.stringify(analytics);
      }),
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
    principals,
  });
  const agent = createAgentSessionService({
    queryClient: options.queryClient,
    draftAccountId: accountId,
    waitForDocument: async (documentId) => {
      if (getWorkspaceOriginKind(documentId) === 'hosted')
        await currentDocumentSync?.waitForReady(documentId);
    },
    captureRequest: captureAgentRequest,
    ...(localAgentRequest && {
      captureOnDeviceRequest(documentId) {
        assertFull();
        if (documentId === undefined) return localAgentRequest;
        if (getWorkspaceOriginKind(documentId) !== 'hosted') return undefined;
        const libraryId = hostedAgentLibraryId(env.VITE_API_URL);
        agentAnalyticsLibraries.add(libraryId);
        return localAgentRequestFor(
          documentId,
          libraryId,
          agentOrigin?.signal,
        );
      },
    }),
    attachmentsAvailable: (documentId) =>
      getWorkspaceOriginKind(documentId) !== 'local' || !!localAgent,
    localFiles: () => options.localHost?.()?.localFile,
    localDevice,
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
      agent.dispose(lifetime.signal.reason);
      await releaseLocalAgent();
      await aiExecution.dispose();
      await drainLocal();
    },
  };
}
