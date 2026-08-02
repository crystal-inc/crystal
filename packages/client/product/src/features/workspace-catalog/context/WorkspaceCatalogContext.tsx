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

/**
 * The catalog acquisition, published from the moment the provider mounts.
 *
 * The provider sits above the router and never withholds its children, so the
 * two pre-ready states are part of the contract rather than something only the
 * provider ever sees: `RequireWorkspaceCatalog` turns them into the dashboard's
 * blocking UI, and the editor — which needs a catalog for its name but not for
 * its document — degrades on them instead of being taken down by them.
 */
export type WorkspaceCatalogState =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; value: WorkspaceCatalogContextValue };

export const WorkspaceCatalogContext =
  createContext<WorkspaceCatalogState | null>(null);

/**
 * The raw acquisition when a provider is mounted, otherwise `null`.
 *
 * For consumers that must tell "still opening" from "will never open" — a UI
 * that degrades has to say WHICH degradation it is showing.
 */
export function useWorkspaceCatalogState(): WorkspaceCatalogState | null {
  return use(WorkspaceCatalogContext);
}

/**
 * The catalog once it is ready, otherwise `null` — while it is still opening,
 * after it failed to open, and when no provider is mounted at all.
 *
 * Only the dashboard requires a catalog. The editor merely records a visit
 * through it, so it must keep opening a document on a device where catalog
 * storage is unavailable — private browsing, an exhausted quota — rather than
 * refusing to start.
 */
export function useOptionalWorkspaceCatalog(): WorkspaceCatalogContextValue | null {
  const state = use(WorkspaceCatalogContext);
  return state?.status === 'ready' ? state.value : null;
}

export function useWorkspaceCatalog(): WorkspaceCatalogContextValue {
  const state = use(WorkspaceCatalogContext);
  if (!state) {
    throw new Error(
      'useWorkspaceCatalog must be used within WorkspaceCatalogProvider',
    );
  }
  if (state.status !== 'ready') {
    throw new Error(
      `useWorkspaceCatalog requires a ready catalog, but the catalog is '${state.status}'. ` +
        'Render this consumer under RequireWorkspaceCatalog, or read ' +
        'useOptionalWorkspaceCatalog if it should degrade instead.',
    );
  }
  return state.value;
}
