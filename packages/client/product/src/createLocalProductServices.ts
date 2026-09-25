import { createLocalWorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createConversationApplication } from './features/conversations/application/createConversationApplication';
import { IndexedDbConversationRepository } from './features/conversations/repository/IndexedDbConversationRepository';
import { createApiConversationRuntime } from './features/conversations/runtime/ApiConversationRuntime';
import { browserAuthSession } from './features/auth/authSession';
import { passwordAuthApi } from './features/auth/api/passwordAuthApi';
import { createEditorDesignAgentRuntime } from './features/design-agent/composition/createDesignAgentRuntime';
import { env } from './env';
import { createLocalDocumentConnection } from './features/editor/core/workspace/connectLocalDocument';

export function createLocalProductServices(): ProductServices {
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
    designAgent: createEditorDesignAgentRuntime({ session: browserAuthSession }),
    connectLocalDocument:
      env.VITE_LOCAL_DOCUMENT_CONNECTION === 'true'
        ? createLocalDocumentConnection({
            baseUrl: env.VITE_API_URL,
            session: browserAuthSession,
          })
        : undefined,
    conversations: {
      application: createConversationApplication(
        new IndexedDbConversationRepository(),
        { runtime: createApiConversationRuntime() },
      ),
      queryOptions: localQueryOptions,
    },
    workspaceCatalog: {
      createWorkspaceCatalog: createLocalWorkspaceCatalog,
      queryOptions: localQueryOptions,
      mutationOptions: localMutationOptions,
    },
    workspacePreview: {
      // Resolved per host: the browser variant allocates its own offscreen
      // renderer, every other host reports the capability absent.
      createRenderer: createWorkspacePreviewRenderer,
      createSource: () => ({
        open: (workspaceId) => WorkspaceDoc.open({ workspaceId }),
      }),
      queryOptions: localQueryOptions,
      mutationOptions: localMutationOptions,
    },
  };
}
