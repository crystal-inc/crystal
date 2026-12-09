import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { WorkspaceId } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import {
  catalogHoldsDocument,
  useWorkspaceCatalog,
} from '../context/WorkspaceCatalogContext';
import { useWorkspaceCatalogResourceCache } from '../queries/useWorkspaceCatalogResourceCache';

/**
 * Records one visit to the workspace that is open, for as long as it is open,
 * and brings every file list up to date with it at once.
 *
 * It is rendered under `RequireWorkspaceCatalog` rather than reading an
 * optional catalog itself, so the catalog arriving is what mounts it. On a cold
 * deep link to the editor — or a refresh inside it — the catalog lands well
 * after the document is open, and an editor that had captured the catalog at
 * its own mount would have captured nothing and never recorded the visit.
 *
 * Recording is best-effort and deliberately off the document's critical path:
 * an unreachable catalog cannot stop a workspace from opening, and a workspace
 * that failed to open is never rendered here, so an unknown deep link still
 * creates no catalog metadata as a side effect.
 */
export function WorkspaceVisitRecorder({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { origin } = useWorkspaceCatalog();
  const binding = useOptionalWorkspaceDocumentBinding();
  if (binding && !catalogHoldsDocument(origin, { ...binding.ref, workspaceId }))
    return null;
  return <RecordVisit workspaceId={workspaceId} />;
}
function RecordVisit({ workspaceId }: { workspaceId: string }) {
  const { catalog, identity } = useWorkspaceCatalog();
  const cache = useWorkspaceCatalogResourceCache();

  useMountEffect(() => {
    const controller = new AbortController();

    void catalog
      .recordVisit(workspaceId as WorkspaceId, identity.userId, Date.now(), {
        signal: controller.signal,
      })
      // The file lists reorder now, while the file is open, rather than in
      // front of the user when they go back to one.
      .then(() => {
        if (!controller.signal.aborted) return cache.refreshCollections();
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn('[WorkspaceVisitRecorder] visit recording failed', error);
      });

    return () => controller.abort();
  });

  return null;
}
