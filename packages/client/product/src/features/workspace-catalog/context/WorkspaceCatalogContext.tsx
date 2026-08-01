import { createContext, use } from 'react';
import type { LocalIdentity, WorkspaceCatalog } from '@repo/workspace';
import type {
  ProductMutationOptions,
  ProductQueryOptions,
} from '@/composition';

export interface WorkspaceCatalogContextValue {
  catalog: WorkspaceCatalog;
  identity: LocalIdentity;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export const WorkspaceCatalogContext =
  createContext<WorkspaceCatalogContextValue | null>(null);

export function useWorkspaceCatalog(): WorkspaceCatalogContextValue {
  const value = use(WorkspaceCatalogContext);
  if (!value) {
    throw new Error(
      'useWorkspaceCatalog must be used within WorkspaceCatalogProvider',
    );
  }
  return value;
}
