import { createContext, use } from 'react';
import type { LocalIdentity, WorkspaceCatalog } from '@repo/workspace';
import type {
  WorkspaceCatalogMutationOptions,
  WorkspaceCatalogQueryOptions,
} from '@/composition';

export interface WorkspaceCatalogContextValue {
  catalog: WorkspaceCatalog;
  identity: LocalIdentity;
  queryOptions: WorkspaceCatalogQueryOptions;
  mutationOptions: WorkspaceCatalogMutationOptions;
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
