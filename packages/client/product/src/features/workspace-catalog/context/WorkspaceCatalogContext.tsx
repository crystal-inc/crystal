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

/**
 * The catalog when one is mounted, otherwise `null`.
 *
 * Only the dashboard requires a catalog. The editor merely records a visit
 * through it, so it must keep opening a document on a device where catalog
 * storage is unavailable — private browsing, an exhausted quota — rather than
 * refusing to start.
 */
export function useOptionalWorkspaceCatalog(): WorkspaceCatalogContextValue | null {
  return use(WorkspaceCatalogContext);
}

export function useWorkspaceCatalog(): WorkspaceCatalogContextValue {
  const value = use(WorkspaceCatalogContext);
  if (!value) {
    throw new Error(
      'useWorkspaceCatalog must be used within WorkspaceCatalogProvider',
    );
  }
  return value;
}
