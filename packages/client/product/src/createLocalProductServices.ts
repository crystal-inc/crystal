import {
  createHostedCatalogScope,
  type HostedCatalogScope,
} from './features/workspace-catalog/hostedCatalogTransport';
import { createResourceLinkContext } from './features/workspace-catalog/resourceLinkContext';
import { createHostedCatalogApi } from './features/workspace-catalog/hostedCatalogApi';
import { createLocalWorkspaceCatalog } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createWorkspacePreviewSource } from './features/workspace-preview/generation/workspacePreviewSource';
import { createAiExecutionService } from './features/ai-agent/aiExecutionService';
import { createAgentSessionService } from './features/agent/application/agentSessionService';
import { apiClient } from './shared/api/client';
import type { LocalAiHost } from './platform';
import { browserAuthSession } from './features/auth/authSession';
import { passwordAuthApi } from './features/auth/api/passwordAuthApi';
import { env } from './env';
import { createLocalDocumentSync } from './features/editor/core/workspace/documentSync/createLocalDocumentSync';
import {
  openHostedWorkspaceCatalog,
  type HostedCatalogRuntime,
} from './features/workspace-catalog/hostedCatalogApi';
import type { WorkspaceCatalog } from '@repo/workspace';

export function createLocalProductServices(
  options: { localHost?: () => LocalAiHost | undefined } = {},
): ProductServices {
  const hosted = new WeakMap<WorkspaceCatalog, HostedCatalogRuntime>();
  const createConfiguredWorkspaceCatalog = async (signal?: AbortSignal) => {
    if (env.VITE_HOSTED_WORKSPACE_CATALOG !== 'true')
      return createLocalWorkspaceCatalog();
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
    createDocumentSync:
      env.VITE_LOCAL_DOCUMENT_CONNECTION === 'true'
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
