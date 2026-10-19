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

  return (
    <workspaceCatalogAcquisition.Provider
      acquire={(signal) =>
        acquireWorkspaceCatalog(service, invalidateCatalogQueries, signal)
      }
    >
      {children}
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
): Promise<Acquired<WorkspaceCatalogContextValue>> {
  const catalog = await service.createWorkspaceCatalog(signal);
  const destroy = destroyOnce(catalog);

  try {
    signal.throwIfAborted();
    const identity = await catalog.getLocalIdentity();
    signal.throwIfAborted();
    const unsubscribe = catalog.subscribe(() => {
      void invalidateCatalogQueries();
    });

    return {
      value: {
        catalog,
        hosted: service.getHostedRuntime?.(catalog),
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
