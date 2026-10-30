import {
  createHostedCatalogScope,
  type HostedCatalogScope,
  createResourceLinkContext,
  createHostedCatalogApi,
  openHostedWorkspaceCatalog,
  type HostedCatalogRuntime,
} from './features/workspace-catalog';

import {
  configureWorkspaceBackend,
  type WorkspaceCatalog,
} from '@repo/workspace';
import { type ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createWorkspacePreviewSource } from './features/workspace-preview/generation/workspacePreviewSource';
import { createAiExecutionService } from './features/ai-agent/aiExecutionService';
import { createAgentSessionService } from './features/agent/application/agentSessionService';
import { apiClient } from './shared/api/client';
import { type LocalAiHost } from './platform';
import { browserAuthSession } from './features/auth/authSession';
import { passwordAuthApi } from './features/auth/api/passwordAuthApi';
import { env } from './env';
import { createLocalDocumentSync } from './features/editor/core/workspace/documentSync/createLocalDocumentSync';

export function createLocalProductServices(
  options: { localHost?: () => LocalAiHost | undefined } = {},
): ProductServices {
  // The document store is a process-wide choice made once, here, from the
  // build configuration; production default stays 'yjs'.
  const documentStore = env.VITE_DOCUMENT_STORE ?? 'yjs';
  configureWorkspaceBackend(documentStore);
  const hosted = new WeakMap<WorkspaceCatalog, HostedCatalogRuntime>();
  const createConfiguredWorkspaceCatalog = async (signal?: AbortSignal) => {
    // Creation and editor access must use the same account/server authority.
    // The authenticated bootstrap selects the supported catalog version; a
    // missing client flag must never create files only in the device catalog.
    const opened = await openHostedWorkspaceCatalog({
      baseUrl: env.VITE_API_URL,
      session: browserAuthSession,
      signal,
    });
    hosted.set(opened.catalog, opened.runtime);
    return opened.catalog;
  };
  let agentScope: HostedCatalogScope | undefined;
  const captureAgentRequest = (documentId?: string) => {
    try {
      agentScope?.assertActive();
    } catch {
      agentScope?.destroy();
      agentScope = undefined;
    }
    agentScope ??= createHostedCatalogScope({
      baseUrl: env.VITE_API_URL,
      session: browserAuthSession,
    });
    const origin = documentId
      ? createResourceLinkContext({ scope: agentScope }).capture({
          kind: 'workspace',
          id: documentId,
        })
      : undefined;
    return {
      api: createHostedCatalogApi(agentScope, origin),
      getAuthorization: agentScope.session.getRequestAuthorization,
      signal: agentScope.signal,
    };
  };
  const aiExecution = createAiExecutionService({
    localHost: options.localHost,
    session: browserAuthSession,
    api: apiClient,
  });
  const localQueryOptions = {
    networkMode: 'always',
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  } as const;
  const localMutationOptions = {
    networkMode: 'always',
    retry: false,
  } as const;

  return {
    // Every host runs the same authenticated product: the session gates it, and the password
    // endpoints are handed over beside it so both always reach the same server.
    auth: { session: browserAuthSession, api: passwordAuthApi },
    // Document sync carries Yjs updates; a compact document has none to send.
    createDocumentSync:
      env.VITE_LOCAL_DOCUMENT_CONNECTION === 'true' && documentStore === 'yjs'
        ? (session) =>
            createLocalDocumentSync({
              baseUrl: env.VITE_API_URL,
              session,
            })
        : undefined,
    aiExecution,
    agent: createAgentSessionService({
      captureRequest: captureAgentRequest,
      api: apiClient,
      connectDevice: () => aiExecution.connectDevice(),
      discoverDeviceModels: () => aiExecution.discoverDeviceModels(),
      subscribeDeviceConnected: (listener) =>
        aiExecution.subscribeConnected(listener),
      uploadBaseUrl: env.VITE_API_URL,
      getAuthorization: () => browserAuthSession.getRequestAuthorization(),
    }),
    workspaceCatalog: {
      createWorkspaceCatalog: createConfiguredWorkspaceCatalog,
      getHostedRuntime: (catalog) => hosted.get(catalog),
      queryOptions: localQueryOptions,
      mutationOptions: localMutationOptions,
    },
    workspacePreview: {
      // Resolved per host: the browser variant allocates its own offscreen
      // renderer, every other host reports the capability absent.
      createRenderer: createWorkspacePreviewRenderer,
      createSource: createWorkspacePreviewSource,
      queryOptions: localQueryOptions,
      mutationOptions: localMutationOptions,
    },
  };
}
