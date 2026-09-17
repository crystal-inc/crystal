import { createLocalWorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { browserAuthSession } from './features/auth/authSession';
import { env } from './env';
import { createLocalDocumentConnection } from './features/editor/core/workspace/connectLocalDocument';

export function createLocalProductServices(): ProductServices {
  return {
    connectLocalDocument:
      env.VITE_LOCAL_DOCUMENT_CONNECTION === 'true'
        ? createLocalDocumentConnection({
            baseUrl: env.VITE_API_URL,
            session: browserAuthSession,
          })
        : undefined,
    auth: {
      session: browserAuthSession,
      signInHref: env.VITE_AUTH_SIGN_IN_URL,
    },
    workspaceCatalog: {
      createWorkspaceCatalog: createLocalWorkspaceCatalog,
      queryOptions: {
        networkMode: 'always',
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: false,
      },
      mutationOptions: {
        networkMode: 'always',
        retry: false,
      },
    },
    workspacePreview: {
      // Resolved per host: the browser variant allocates its own offscreen
      // renderer, every other host reports the capability absent.
      createRenderer: createWorkspacePreviewRenderer,
      createSource: () => ({
        open: (workspaceId) => WorkspaceDoc.open({ workspaceId }),
      }),
      queryOptions: {
        networkMode: 'always',
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: false,
      },
      mutationOptions: {
        networkMode: 'always',
        retry: false,
      },
    },
  };
}
