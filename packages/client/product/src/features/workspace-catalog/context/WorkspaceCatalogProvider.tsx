import { LocalCatalogFailure } from '@/features/local-library/LocalCatalogFailure';
import { getLocalWorkspaceCatalogBinding } from '@repo/workspace';
import { useOptionalNavigation } from '@/navigation/RouterProvider';
import {
  catalogSelectionForRoute,
  type CatalogSelection,
} from '@/navigation/workspaceRoutes';
import type { ReactNode } from 'react';
import type { WorkspaceCatalog } from '@repo/workspace';
import type { WorkspaceCatalogService } from '@/composition';
import type { Acquired } from '@/shared/acquisition/createAcquisitionContext';
import { useWorkspaceCatalogInvalidation } from '../queries/useWorkspaceCatalogInvalidation';
import {
  workspaceCatalogAcquisition,
  type WorkspaceCatalogContextValue,
} from './WorkspaceCatalogContext';

interface WorkspaceCatalogProviderProps {
  service: WorkspaceCatalogService;
  children: ReactNode;
}

function destroyOnce(catalog: WorkspaceCatalog): () => void {
  let destroyed = false;
  return () => {
    if (destroyed) return;
    destroyed = true;
    void catalog.destroy().catch(() => undefined);
  };
}

/**
 * Acquires the workspace catalog and publishes its state — WITHOUT ever
 * withholding its children.
 *
 * That is the whole point of the split. This provider sits above the router, so
 * every route can reach the catalog, but a catalog that cannot open must not
 * become the product's failure: `designer-workspace-catalog-v1` and a
 * workspace's own `designer-workspace-<id>` are separate databases, and an
 * editor whose document opens fine has no business being replaced by the other
 * one's error. Screens that genuinely cannot work without a catalog state that
 * requirement with `RequireWorkspaceCatalog`, which is where the failure is
 * reported — next to the screens it actually stops.
 */
export function WorkspaceCatalogProvider({
  service,
  children,
}: WorkspaceCatalogProviderProps) {
  const invalidateCatalogQueries = useWorkspaceCatalogInvalidation();
  const navigation = useOptionalNavigation();
  const selection = navigation
    ? catalogSelectionForRoute(navigation.route)
    : undefined;

  return (
    <workspaceCatalogAcquisition.Provider
      key={selection ? JSON.stringify(selection) : 'default'}
      acquire={(signal) =>
        acquireWorkspaceCatalog(
          service,
          invalidateCatalogQueries,
          signal,
          selection,
        )
      }
    >
      {children}
      <LocalCatalogFailure />
    </workspaceCatalogAcquisition.Provider>
  );
}

/**
 * Open one catalog, read the local identity from it, and subscribe it to query
 * invalidation.
 *
 * The instance and its subscription share ONE owner: whatever ends the
 * acquisition also ends the subscription, so no teardown path can leave a live
 * listener behind a destroyed instance — including a StrictMode setup whose
 * catalog resolves after its own synthetic cleanup.
 */
async function acquireWorkspaceCatalog(
  service: WorkspaceCatalogService,
  invalidateCatalogQueries: () => Promise<void>,
  signal: AbortSignal,
  selection?: CatalogSelection,
): Promise<Acquired<WorkspaceCatalogContextValue>> {
  if (selection?.kind === 'unavailable')
    throw new Error('Local library address is unavailable');
  const catalog = await service.createWorkspaceCatalog(signal, selection);
  const destroy = destroyOnce(catalog);

  try {
    signal.throwIfAborted();
    const identity = await catalog.getLocalIdentity();
    signal.throwIfAborted();
    const hosted = service.getHostedRuntime?.(catalog);
    const local = getLocalWorkspaceCatalogBinding(catalog);
    if (
      selection?.kind === 'local' &&
      local?.origin?.libraryId !== selection.libraryId
    )
      throw new Error('Local catalog selection does not match its origin');
    if (local && !local.origin)
      throw new Error('Local catalog origin is unavailable');
    const origin =
      local?.origin ??
      (hosted
        ? {
            kind: 'hosted' as const,
            endpoint: hosted.scope.endpoint,
            accountId: hosted.scope.userId,
            sessionId: hosted.scope.sessionId,
          }
        : undefined);
    const scopeKey =
      hosted?.scope.key ??
      (origin?.kind === 'local'
        ? JSON.stringify([
            'catalog',
            'local',
            origin.accountId,
            origin.libraryId,
          ])
        : undefined);
    const unsubscribe = catalog.subscribe(() => {
      void invalidateCatalogQueries();
    });

    return {
      value: {
        catalog,
        hosted,
        origin,
        scopeKey,
        identity,
        queryOptions: service.queryOptions,
        mutationOptions: service.mutationOptions,
      },
      release: () => {
        unsubscribe();
        destroy();
      },
    };
  } catch (error) {
    destroy();
    throw error;
  }
}
