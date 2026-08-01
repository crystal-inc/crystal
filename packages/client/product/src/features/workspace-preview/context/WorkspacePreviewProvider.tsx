import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspacePreviewService } from '@/composition';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { DefaultWorkspacePreviewGenerator } from '../generation/DefaultWorkspacePreviewGenerator';
import type { WorkspacePreviewRenderer } from '../generation/types';
import { useWorkspacePreviewInvalidation } from '../queries/useWorkspacePreviewInvalidation';
import { useWorkspacePreviewUrlLifecycle } from '../queries/useWorkspacePreviewUrlLifecycle';
import { WorkspacePreviewUrlRegistry } from '../storage/WorkspacePreviewUrlRegistry';
import {
  WorkspacePreviewContext,
  type WorkspacePreviewContextValue,
} from './WorkspacePreviewContext';

interface WorkspacePreviewProviderProps {
  service: WorkspacePreviewService;
  children: ReactNode;
}

interface WorkspacePreviewRuntime {
  value: WorkspacePreviewContextValue;
  renderer: WorkspacePreviewRenderer | null;
}

function createRuntime(
  service: WorkspacePreviewService,
  catalog: ReturnType<typeof useWorkspaceCatalog>['catalog'],
): WorkspacePreviewRuntime {
  // A host without a renderer still reads and displays previews another host
  // generated; only the generator is absent.
  const renderer = service.createRenderer();
  const value: WorkspacePreviewContextValue = {
    repository: catalog.previews,
    generator: renderer
      ? new DefaultWorkspacePreviewGenerator({
          repository: catalog.previews,
          renderer,
          source: service.createSource(),
        })
      : null,
    urlRegistry: new WorkspacePreviewUrlRegistry(),
    queryOptions: service.queryOptions,
    mutationOptions: service.mutationOptions,
  };
  return { value, renderer };
}

/** Owns exactly one live preview runtime for each mounted ready catalog. */
export function WorkspacePreviewProvider({
  service,
  children,
}: WorkspacePreviewProviderProps) {
  const invalidatePreviewQueries = useWorkspacePreviewInvalidation();
  const connectUrlLifecycle = useWorkspacePreviewUrlLifecycle();
  const { catalog } = useWorkspaceCatalog();
  const [runtime, setRuntime] = useState<WorkspacePreviewRuntime | null>(null);

  useMountEffect(() => {
    // Runtime creation belongs to the effect setup so React StrictMode's
    // synthetic cleanup tears down only that setup's instance. The following
    // setup publishes a fresh, live renderer instead of reusing a destroyed
    // lazy-state value (and discarded render initializers cannot leak one).
    const ownedRuntime = createRuntime(service, catalog);
    const unsubscribe = ownedRuntime.value.repository.subscribe(() => {
      void invalidatePreviewQueries();
    });
    // Object URLs live exactly as long as the query entry that can render them.
    const releaseUrls = connectUrlLifecycle(ownedRuntime.value.urlRegistry);
    setRuntime(ownedRuntime);
    return () => {
      releaseUrls();
      unsubscribe();
      ownedRuntime.value.urlRegistry.destroy();
      void ownedRuntime.renderer?.destroy().catch(() => undefined);
    };
  });

  if (!runtime) return null;

  return (
    <WorkspacePreviewContext value={runtime.value}>
      {children}
    </WorkspacePreviewContext>
  );
}
