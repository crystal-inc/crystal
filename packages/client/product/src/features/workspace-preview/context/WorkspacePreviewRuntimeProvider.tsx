import type { HostedCatalogRuntime } from '@/features/workspace-catalog/hostedCatalogApi';
import type { ReactNode } from 'react';
import type { WorkspaceCatalog } from '@repo/workspace';
import type { WorkspacePreviewService } from '@/composition';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import type { Acquired } from '@/shared/acquisition/createAcquisitionContext';
import { useAppThemeStore } from '@/shared/stores/theme';
import { DefaultWorkspacePreviewGenerator } from '../generation/DefaultWorkspacePreviewGenerator';
import { useWorkspacePreviewInvalidation } from '../queries/useWorkspacePreviewInvalidation';
import { useWorkspacePreviewUrlLifecycle } from '../queries/useWorkspacePreviewUrlLifecycle';
import { WorkspacePreviewUrlRegistry } from '../storage/WorkspacePreviewUrlRegistry';
import {
  workspacePreviewRuntimeAcquisition,
  type WorkspacePreviewRuntime,
} from './WorkspacePreviewRuntimeContext';

interface WorkspacePreviewRuntimeProviderProps {
  service: WorkspacePreviewService;
  children: ReactNode;
}

interface AcquireRuntimeOptions {
  service: WorkspacePreviewService;
  catalog: WorkspaceCatalog;
  hosted?: HostedCatalogRuntime;
  invalidatePreviewQueries: () => Promise<void>;
  connectUrlLifecycle: (registry: WorkspacePreviewUrlRegistry) => () => void;
}

/**
 * Publishes the preview runtime for whichever catalog is ready, without ever
 * withholding its children.
 *
 * The runtime belongs above the router because the EDITOR is what drives a
 * bake: an open document is what feeds the checkpoint scheduler (see the
 * feature README). A provider scoped to the dashboard would leave the cards it
 * draws with nothing to draw.
 */
export function WorkspacePreviewRuntimeProvider({
  service,
  children,
}: WorkspacePreviewRuntimeProviderProps) {
  const context = useOptionalWorkspaceCatalog();
  const catalog = context?.catalog ?? null;
  const invalidatePreviewQueries = useWorkspacePreviewInvalidation();
  const connectUrlLifecycle = useWorkspacePreviewUrlLifecycle();

  return (
    <workspacePreviewRuntimeAcquisition.Provider
      // Nothing to acquire until the catalog lands: the runtime is bound to
      // that catalog's preview repository.
      acquire={
        catalog
          ? () =>
              acquireRuntime({
                service,
                catalog,
                hosted: context?.hosted,
                invalidatePreviewQueries,
                connectUrlLifecycle,
              })
          : null
      }
    >
      {children}
    </workspacePreviewRuntimeAcquisition.Provider>
  );
}

function acquireRuntime({
  service,
  catalog,
  hosted,
  invalidatePreviewQueries,
  connectUrlLifecycle,
}: AcquireRuntimeOptions): Acquired<WorkspacePreviewRuntime> {
  // A host without a renderer still reads and displays previews another host
  // generated; only the generator is absent.
  const passive = hosted?.version === 2;
  const renderer = passive ? null : service.createRenderer();
  const urlRegistry = new WorkspacePreviewUrlRegistry();
  const generator = renderer
    ? new DefaultWorkspacePreviewGenerator({
        repository: catalog.previews,
        renderer,
        source: service.createSource(),
        getTheme: () => useAppThemeStore.getState().theme,
      })
    : null;
  let active = true;
  const assertActive = () => {
    if (!active) throw new Error('Preview runtime retired.');
    hosted?.scope.assertActive();
  };
  const retire = () => {
    active = false;
    urlRegistry.destroy();
  };
  hosted?.scope.signal.addEventListener('abort', retire, { once: true });
  const value: WorkspacePreviewRuntime = {
    policy: passive ? 'hosted-passive' : undefined,
    scopeKey: hosted?.scope.key,
    assertActive,
    repository: catalog.previews,
    generator,
    urlRegistry,
    queryOptions: service.queryOptions,
    mutationOptions: service.mutationOptions,
  };

  const unsubscribe = value.repository.subscribe(() => {
    void invalidatePreviewQueries();
  });
  // Object URLs live exactly as long as the query entry that can render them.
  const releaseUrls = connectUrlLifecycle(urlRegistry);

  return {
    value,
    release: () => {
      retire();
      hosted?.scope.signal.removeEventListener('abort', retire);
      releaseUrls();
      unsubscribe();
      urlRegistry.destroy();
      const generatorClosed = generator?.close();
      void renderer
        ?.destroy()
        .then(() => generatorClosed)
        .catch(() => undefined);
    },
  };
}
