import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceCatalog } from '@repo/workspace';
import type { WorkspacePreviewService } from '@/composition';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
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
  catalog: WorkspaceCatalog,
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

/**
 * Publishes the preview runtime for whichever catalog is ready, without ever
 * withholding its children.
 *
 * The runtime belongs above the router because the EDITOR is what drives a
 * bake: opening a document is what subscribes the checkpoint scheduler to the
 * document's revision (see the feature README). A provider scoped to the
 * dashboard would leave the cards it draws with nothing to draw.
 */
export function WorkspacePreviewProvider({
  service,
  children,
}: WorkspacePreviewProviderProps) {
  const catalog = useOptionalWorkspaceCatalog()?.catalog ?? null;
  const [runtime, setRuntime] = useState<WorkspacePreviewRuntime | null>(null);

  return (
    <WorkspacePreviewContext value={runtime?.value ?? null}>
      {/*
        The owner mounts on the catalog's single ready transition —
        `WorkspaceCatalogProvider` acquires exactly one catalog per lifetime, so
        this is a one-way null → catalog edge, never a swap.
      */}
      {catalog ? (
        <WorkspacePreviewRuntimeOwner
          service={service}
          catalog={catalog}
          onRuntime={setRuntime}
        />
      ) : null}
      {children}
    </WorkspacePreviewContext>
  );
}

/**
 * Owns exactly one live preview runtime for the catalog it was mounted for.
 *
 * It renders nothing and sits BESIDE the provider's children rather than around
 * them: the provider is above the router, so wrapping children here would
 * remount the whole routed subtree — an open editor included — at the moment
 * the catalog resolves.
 */
function WorkspacePreviewRuntimeOwner({
  service,
  catalog,
  onRuntime,
}: {
  service: WorkspacePreviewService;
  catalog: WorkspaceCatalog;
  onRuntime: (runtime: WorkspacePreviewRuntime | null) => void;
}) {
  const invalidatePreviewQueries = useWorkspacePreviewInvalidation();
  const connectUrlLifecycle = useWorkspacePreviewUrlLifecycle();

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
    onRuntime(ownedRuntime);
    return () => {
      // Retract before tearing down, so a consumer can never be handed a
      // runtime whose renderer this cleanup has already destroyed.
      onRuntime(null);
      releaseUrls();
      unsubscribe();
      ownedRuntime.value.urlRegistry.destroy();
      void ownedRuntime.renderer?.destroy().catch(() => undefined);
    };
  });

  return null;
}
