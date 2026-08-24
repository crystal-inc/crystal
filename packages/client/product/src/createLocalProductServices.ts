import { createLocalWorkspaceCatalog, WorkspaceDoc } from '@repo/workspace';
import type { ProductServices } from './composition';
import { createWorkspacePreviewRenderer } from './features/workspace-preview/generation/previewRenderer';
import { createConversationApplication } from './features/conversations/application/createConversationApplication';
import { IndexedDbConversationRepository } from './features/conversations/repository/IndexedDbConversationRepository';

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
    conversations: {
      application: createConversationApplication(
        new IndexedDbConversationRepository(),
      ),
      queryOptions: localQueryOptions,
      mutationOptions: localMutationOptions,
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
