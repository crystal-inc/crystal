import { useCallback } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import {
  useRenameWorkspaceMutation,
  useWorkspaceCatalogState,
  useWorkspaceSummary,
} from '@/features/workspace-catalog';

/** Whether the catalog that names the open workspace can be reached. */
export type WorkspaceNameAvailability = 'loading' | 'unavailable' | 'ready';

/**
 * Report which of the three name states the editor is in.
 *
 * The catalog provider is non-blocking by design, so the editor opens before
 * the catalog resolves and keeps running when it never does. `useWorkspaceName`
 * needs a ready catalog; callers switch on this first and render a
 * non-editable name for the other two, because a rename control that quietly
 * did nothing would be worse than no control at all.
 */
export function useWorkspaceNameAvailability(): WorkspaceNameAvailability {
  const state = useWorkspaceCatalogState();
  if (!state || state.status === 'error') return 'unavailable';
  return state.status;
}

/**
 * Resolve and rename the current editor workspace through WorkspaceCatalog.
 *
 * Requires a ready catalog — check `useWorkspaceNameAvailability` and mount
 * this hook's consumer only for `'ready'`.
 *
 * Recent is the catalog's cross-location collection and includes both Draft
 * and Project workspaces after bootstrap records the current user's visit.
 * Unknown deep links remain a display-only `Untitled` fallback: this hook never
 * creates metadata as a side effect of reading or renaming.
 */
export function useWorkspaceName(workspaceId: string | null): {
  name: string;
  rename: (next: string) => void;
} {
  const id = workspaceId as WorkspaceId | null;
  const workspace = useWorkspaceSummary(workspaceId);
  const { mutate: renameWorkspace } = useRenameWorkspaceMutation();
  const rename = useCallback(
    (next: string) => {
      if (id) renameWorkspace({ id, name: next });
    },
    [id, renameWorkspace],
  );

  return {
    name: workspace.data?.name || 'Untitled',
    rename,
  };
}
