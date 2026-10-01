import { createLocalWorkspaceCatalog } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createWorkspacePreviewSource } from './features/workspace-preview/generation/workspacePreviewSource';
import { createConversationApplication } from './features/conversations/application/createConversationApplication';
import { IndexedDbConversationRepository } from './features/conversations/repository/IndexedDbConversationRepository';
import { createRoutedConversationRuntime } from './features/conversations/runtime/RoutedConversationRuntime';
import { createAiExecutionService } from './features/ai-agent/aiExecutionService';
import { createAgentSessionService } from './features/agent/application/agentSessionService';
import { apiClient } from './shared/api/client';
import type { LocalAiHost } from './platform';
import { browserAuthSession } from './features/auth/authSession';
import { passwordAuthApi } from './features/auth/api/passwordAuthApi';
import { createEditorDesignAgentRuntime } from './features/design-agent/composition/createDesignAgentRuntime';
import { env } from './env';
import { createLocalDocumentSync } from './features/editor/core/workspace/documentSync/createLocalDocumentSync';
import { createHostedCatalogTransport } from './features/workspace-catalog/hostedCatalogTransport';

async function createConfiguredWorkspaceCatalog() {
  if (env.VITE_HOSTED_WORKSPACE_CATALOG !== 'true')
    return createLocalWorkspaceCatalog();
  const snapshot = browserAuthSession.getSnapshot();
  if (snapshot.status !== 'authenticated')
    throw new Error('Sign in before opening the hosted workspace catalog.');
  const userId = snapshot.principal.userId;
  return createLocalWorkspaceCatalog({
    dbName: `designer-hosted-workspace-catalog-v1:${env.VITE_API_URL}:${userId}`,
    bootstrapIds: {
      userId,
      teamId: `team_${userId}`,
      projectId: `project_${userId}`,
      workspaceId: `workspace_${userId}`,
    },
    remote: createHostedCatalogTransport({
      baseUrl: env.VITE_API_URL,
      session: browserAuthSession,
      userId,
    }),
  });
}

export function createLocalProductServices(
  options: { localHost?: () => LocalAiHost | undefined } = {},
): ProductServices {
  const aiExecution = createAiExecutionService({
    localHost: options.localHost,
    session: browserAuthSession,
    api: apiClient,
  });
  const conversationRuntime = createRoutedConversationRuntime(aiExecution);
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
    // Server-run design generation rides the same session: the runtime is a read-and-request
    // surface over it, and it is what makes the agent's canvas work a durable design run.
    designAgent: createEditorDesignAgentRuntime({
      session: browserAuthSession,
    }),
    createDocumentSync:
      env.VITE_LOCAL_DOCUMENT_CONNECTION === 'true'
        ? (session) =>
            createLocalDocumentSync({
              baseUrl: env.VITE_API_URL,
              session,
            })
        : undefined,
    conversations: {
      application: createConversationApplication(
        new IndexedDbConversationRepository(),
        { runtime: conversationRuntime },
      ),
      runtime: conversationRuntime,
      aiExecution,
      queryOptions: localQueryOptions,
    },
    aiExecution,
    agent: createAgentSessionService({
      api: apiClient,
      connectDevice: () => aiExecution.connectDevice(),
    }),
    workspaceCatalog: {
      createWorkspaceCatalog: createConfiguredWorkspaceCatalog,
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
