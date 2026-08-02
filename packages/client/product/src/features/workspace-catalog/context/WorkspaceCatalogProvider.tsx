import { useMemo, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { LocalIdentity, WorkspaceCatalog } from '@repo/workspace';
import type { WorkspaceCatalogService } from '@/composition';
import { useWorkspaceCatalogInvalidation } from '../queries/useWorkspaceCatalogInvalidation';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogState,
} from './WorkspaceCatalogContext';

type CatalogAcquisition =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; catalog: WorkspaceCatalog; identity: LocalIdentity };

interface WorkspaceCatalogProviderProps {
  service: WorkspaceCatalogService;
  children: ReactNode;
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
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
  const [acquisition, setAcquisition] = useState<CatalogAcquisition>({
    status: 'loading',
  });

  useMountEffect(() => {
    let active = true;
    let release: (() => void) | undefined;

    void service.createWorkspaceCatalog().then(
      async (catalog) => {
        const destroy = destroyOnce(catalog);
        if (!active) {
          destroy();
          return;
        }
        release = destroy;
        try {
          const identity = await catalog.getLocalIdentity();
          if (!active) {
            destroy();
            return;
          }
          // The instance and its subscription share ONE owner: the effect that
          // created the catalog is also the effect that ends its subscription,
          // so no teardown path can leave a live listener behind a destroyed
          // instance — including a StrictMode setup whose catalog resolves
          // after its own synthetic cleanup.
          const unsubscribe = catalog.subscribe(() => {
            void invalidateCatalogQueries();
          });
          release = () => {
            unsubscribe();
            destroy();
          };
          setAcquisition({ status: 'ready', catalog, identity });
        } catch (error) {
          destroy();
          if (active) setAcquisition({ status: 'error', error: toError(error) });
        }
      },
      (error: unknown) => {
        if (active) setAcquisition({ status: 'error', error: toError(error) });
      },
    );

    return () => {
      active = false;
      release?.();
    };
  });

  const state = useMemo<WorkspaceCatalogState>(
    () =>
      acquisition.status === 'ready'
        ? {
            status: 'ready',
            value: {
              catalog: acquisition.catalog,
              identity: acquisition.identity,
              queryOptions: service.queryOptions,
              mutationOptions: service.mutationOptions,
            },
          }
        : acquisition,
    [acquisition, service],
  );

  return (
    <WorkspaceCatalogContext value={state}>{children}</WorkspaceCatalogContext>
  );
}
