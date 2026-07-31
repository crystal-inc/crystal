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

/** Creates exactly one preview runtime for the lifetime of a ready catalog. */
export function WorkspacePreviewProvider({
  service,
  children,
}: WorkspacePreviewProviderProps) {
  const queryClient = useQueryClient();
  const { catalog } = useWorkspaceCatalog();
  const [runtime] = useState(() => createRuntime(service, catalog));

  useMountEffect(() => {
    const unsubscribe = runtime.value.repository.subscribe(() => {
      void queryClient.invalidateQueries({
        queryKey: workspacePreviewQueryKeys.all,
      });
    });
    return () => {
      unsubscribe();
      runtime.value.urlRegistry.destroy();
      void runtime.renderer.destroy().catch(() => undefined);
    };
  });

  return (
    <WorkspacePreviewContext value={runtime.value}>
      {children}
    </WorkspacePreviewContext>
  );
}
