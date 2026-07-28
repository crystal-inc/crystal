import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { LocalIdentity, WorkspaceCatalog } from '@repo/workspace';
import type { WorkspaceCatalogService } from '@/composition';
import { workspaceCatalogQueryKeys } from '../queries/queryKeys';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from './WorkspaceCatalogContext';

type CatalogState =
  | { status: 'loading' }
  | {
      status: 'ready';
      catalog: WorkspaceCatalog;
      identity: LocalIdentity;
    }
  | { status: 'error'; error: Error };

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

function ReadyWorkspaceCatalogProvider({
  service,
  catalog,
  identity,
  children,
}: WorkspaceCatalogProviderProps & {
  catalog: WorkspaceCatalog;
  identity: LocalIdentity;
}) {
  const queryClient = useQueryClient();

  useMountEffect(() =>
    catalog.subscribe(() => {
      void queryClient.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      });
    }),
  );

  const value: WorkspaceCatalogContextValue = {
    catalog,
    identity,
    queryOptions: service.queryOptions,
    mutationOptions: service.mutationOptions,
  };

  return (
    <WorkspaceCatalogContext value={value}>{children}</WorkspaceCatalogContext>
  );
}

export function WorkspaceCatalogProvider({
  service,
  children,
}: WorkspaceCatalogProviderProps) {
  const [state, setState] = useState<CatalogState>({ status: 'loading' });

  useMountEffect(() => {
    let active = true;
    let disposeCatalog: (() => void) | undefined;

    void service.createWorkspaceCatalog().then(
      async (catalog) => {
        const dispose = destroyOnce(catalog);
        if (!active) {
          dispose();
          return;
        }
        disposeCatalog = dispose;
        try {
          const identity = await catalog.getLocalIdentity();
          if (!active) {
            dispose();
            return;
          }
          setState({ status: 'ready', catalog, identity });
        } catch (error) {
          dispose();
          if (active) setState({ status: 'error', error: toError(error) });
        }
      },
      (error: unknown) => {
        if (active) setState({ status: 'error', error: toError(error) });
      },
    );

    return () => {
      active = false;
      disposeCatalog?.();
    };
  });

  if (state.status === 'loading') {
    return <p role='status'>Loading workspace catalog…</p>;
  }
  if (state.status === 'error') {
    return <p role='alert'>{state.error.message}</p>;
  }

  return (
    <ReadyWorkspaceCatalogProvider
      service={service}
      catalog={state.catalog}
      identity={state.identity}
    >
      {children}
    </ReadyWorkspaceCatalogProvider>
  );
}
