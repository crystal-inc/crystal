import { createLocalWorkspaceCatalog } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createWorkspacePreviewSource } from './features/workspace-preview/generation/workspacePreviewSource';
import { createConversationApplication } from './features/conversations/application/createConversationApplication';
import { IndexedDbConversationRepository } from './features/conversations/repository/IndexedDbConversationRepository';
import { createApiConversationRuntime } from './features/conversations/runtime/ApiConversationRuntime';
import { browserAuthSession } from './features/auth/authSession';
import { createEditorDesignAgentRuntime } from './features/design-agent/composition/createDesignAgentRuntime';
import { env } from './env';
import { createLocalDocumentSync } from './features/editor/core/workspace/documentSync/createLocalDocumentSync';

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
    // The local composition joins the authenticated stack only when the host
    // names an identity provider; without one the product stays local and
    // unauthenticated, and no sign-in surface can gate it.
    auth: env.VITE_AUTH_SIGN_IN_URL
      ? { session: browserAuthSession, signInHref: env.VITE_AUTH_SIGN_IN_URL }
      : undefined,
    // Server-run design generation rides the same authenticated stack: the
    // runtime is a read-and-request surface over the session, and it is what
    // makes the agent's canvas work execute as a durable design run.
    designAgent: env.VITE_AUTH_SIGN_IN_URL
      ? createEditorDesignAgentRuntime({ session: browserAuthSession })
      : undefined,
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
      createSource: createWorkspacePreviewSource,
      queryOptions: localQueryOptions,
      mutationOptions: localMutationOptions,
    },
  };
}
