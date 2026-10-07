import { useCallback } from 'react';
import type { ProjectId, TeamId, WorkspaceId } from '@repo/workspace';
import {
  useProjects,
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
  /** The project the workspace lives in — `null` for Drafts or while loading.
   *  Carries the team too, so a consumer can list the project's other
   *  workspaces without resolving the location a second time. */
  project: { id: ProjectId; name: string; teamId: TeamId } | null;
} {
  const id = workspaceId as WorkspaceId | null;
  const workspace = useWorkspaceSummary(workspaceId);
  const location = workspace.data?.location ?? null;
  const projects = useProjects(
    location?.kind === 'project' ? location.teamId : null,
  );
  const projectName =
    location?.kind === 'project'
      ? projects.data?.find((entry) => entry.id === location.projectId)?.name
      : undefined;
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
    project:
      location?.kind === 'project' && projectName !== undefined
        ? {
            id: location.projectId,
            name: projectName,
            teamId: location.teamId,
          }
        : null,
  };
}
