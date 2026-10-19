import type { HostedCatalogRuntime } from '../hostedCatalogApi';
import type { LocalIdentity, WorkspaceCatalog } from '@repo/workspace';
import type {
  ProductMutationOptions,
  ProductQueryOptions,
} from '@/composition';
import {
  createAcquisitionContext,
  type AcquisitionState,
} from '@/shared/acquisition/createAcquisitionContext';

export interface WorkspaceCatalogContextValue {
  catalog: WorkspaceCatalog;
  hosted?: HostedCatalogRuntime;
  identity: LocalIdentity;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

/**
 * The catalog acquisition — one instance, published from the moment the
 * provider mounts.
 *
 * The provider sits above the router and never withholds its children, so the
 * two pre-ready states are part of the contract rather than something only the
 * provider ever sees: `RequireWorkspaceCatalog` turns them into the dashboard's
 * blocking UI, and the editor — which needs a catalog for its name but not for
 * its document — degrades on them instead of being taken down by them.
 */
export const workspaceCatalogAcquisition =
  createAcquisitionContext<WorkspaceCatalogContextValue>('WorkspaceCatalog');

export type WorkspaceCatalogState =
  AcquisitionState<WorkspaceCatalogContextValue>;

export const WorkspaceCatalogContext = workspaceCatalogAcquisition.Context;

/**
 * The raw acquisition when a provider is mounted, otherwise `null`.
 *
 * For consumers that must tell "still opening" from "will never open" — a UI
 * that degrades has to say WHICH degradation it is showing.
 */
export const useWorkspaceCatalogState = workspaceCatalogAcquisition.useState;

/**
 * The catalog once it is ready, otherwise `null` — while it is still opening,
 * after it failed to open, and when no provider is mounted at all.
 *
 * Only the dashboard requires a catalog. The editor merely records a visit
 * through it, so it must keep opening a document on a device where catalog
 * storage is unavailable — private browsing, an exhausted quota — rather than
 * refusing to start.
 */
export const useOptionalWorkspaceCatalog =
  workspaceCatalogAcquisition.useOptionalValue;

export const useWorkspaceCatalog = workspaceCatalogAcquisition.useValue;

/**
 * Withholds its subtree until the catalog is ready.
 *
 * `WorkspaceCatalogProvider` is deliberately non-blocking, so this is where a
 * consumer declares that it cannot function without a catalog. Keeping the two
 * apart is what bounds the blast radius: the blocking UI is passed in by the
 * screen that needs it, rather than sitting in front of every route.
 *
 * A consumer that is a side effect rather than a screen — the editor's visit
 * recorder — passes no slots and gets the other half of the same guarantee: it
 * mounts, and therefore runs, exactly when the catalog arrives.
 */
export const RequireWorkspaceCatalog = workspaceCatalogAcquisition.Require;
