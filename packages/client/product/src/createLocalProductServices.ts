import { createLocalWorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';

export function createLocalProductServices(): ProductServices {
  return {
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
