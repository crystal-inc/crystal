import { createLocalWorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createConversationApplication } from './features/conversations/application/createConversationApplication';
import { IndexedDbConversationRepository } from './features/conversations/repository/IndexedDbConversationRepository';
import { createApiConversationRuntime } from './features/conversations/runtime/ApiConversationRuntime';
import { browserAuthSession } from './features/auth/authSession';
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
    // The local composition joins the authenticated stack only when the host
    // names an identity provider; without one the product stays local and
    // unauthenticated, and no sign-in surface can gate it.
    auth: env.VITE_AUTH_SIGN_IN_URL
      ? { session: browserAuthSession, signInHref: env.VITE_AUTH_SIGN_IN_URL }
      : undefined,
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
