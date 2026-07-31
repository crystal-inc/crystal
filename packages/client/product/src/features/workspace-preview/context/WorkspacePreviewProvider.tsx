import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspacePreviewService } from '@/composition';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { DefaultWorkspacePreviewGenerator } from '../generation/DefaultWorkspacePreviewGenerator';
import type { WorkspacePreviewRenderer } from '../generation/types';
import { workspacePreviewQueryKeys } from '../queries/queryKeys';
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
  renderer: WorkspacePreviewRenderer;
}

function createRuntime(
  service: WorkspacePreviewService,
  catalog: ReturnType<typeof useWorkspaceCatalog>['catalog'],
): WorkspacePreviewRuntime {
  const renderer = service.createRenderer();
  const value: WorkspacePreviewContextValue = {
    repository: catalog.previews,
    generator: new DefaultWorkspacePreviewGenerator({
      repository: catalog.previews,
      renderer,
      source: service.createSource(),
    }),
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
  const queryClient = useQueryClient();
  const { catalog } = useWorkspaceCatalog();
  const [runtime, setRuntime] = useState<WorkspacePreviewRuntime | null>(null);

  useMountEffect(() => {
    // Runtime creation belongs to the effect setup so React StrictMode's
    // synthetic cleanup tears down only that setup's instance. The following
    // setup publishes a fresh, live renderer instead of reusing a destroyed
    // lazy-state value (and discarded render initializers cannot leak one).
    const ownedRuntime = createRuntime(service, catalog);
    const unsubscribe = ownedRuntime.value.repository.subscribe(() => {
      void queryClient.invalidateQueries({
        queryKey: workspacePreviewQueryKeys.all,
      });
    });
    setRuntime(ownedRuntime);
    return () => {
      unsubscribe();
      ownedRuntime.value.urlRegistry.destroy();
      void ownedRuntime.renderer.destroy().catch(() => undefined);
    };
  });

  if (!runtime) return null;

  return (
    <WorkspacePreviewContext value={runtime.value}>
      {children}
    </WorkspacePreviewContext>
  );
}
