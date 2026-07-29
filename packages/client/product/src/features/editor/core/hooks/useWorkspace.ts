import { useCallback } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import {
  useRenameWorkspaceMutation,
  useWorkspaceSummary,
} from '@/features/workspace-catalog';

/**
 * Resolve and rename the current editor workspace through WorkspaceCatalog.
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
