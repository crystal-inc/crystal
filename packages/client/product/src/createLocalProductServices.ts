import { createLocalWorkspaceCatalog } from '@repo/workspace';
import type { ProductServices } from './composition';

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
  };
}
