import { useCallback } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import {
  useWorkspaceCatalog,
  workspaceCatalogQueryKeys,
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
  const { catalog, identity, queryOptions, mutationOptions } =
    useWorkspaceCatalog();
  const id = workspaceId as WorkspaceId | null;
  const workspace = useQuery({
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'editor-workspace-name',
      identity.userId,
      id,
    ],
    queryFn: async () => {
      if (!id) return null;
      const team = await catalog.getCurrentTeam();
      const recent = await catalog.listWorkspaces({
        kind: 'recent',
        teamId: team.id,
        userId: identity.userId,
      });
      return recent.find((entry) => entry.id === id) ?? null;
    },
    enabled: id !== null,
    ...queryOptions,
  });
  const renameWorkspace = useMutation({
    mutationFn: async (next: string) => {
      if (!id) return;
      await catalog.renameWorkspace({
        id,
        name: next,
        actorId: identity.userId,
        at: Date.now(),
      });
    },
    ...mutationOptions,
  });
  const rename = useCallback(
    (next: string) => {
      if (id) renameWorkspace.mutate(next);
    },
    [id, renameWorkspace],
  );

  return {
    name: workspace.data?.name || 'Untitled',
    rename,
  };
}
