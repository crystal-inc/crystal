import { createLocalWorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import type { ProductServices } from './composition';
import { WebWorkspacePreviewRenderer } from './features/workspace-preview/generation/WebWorkspacePreviewRenderer';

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
      createRenderer: () => new WebWorkspacePreviewRenderer(),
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
