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
 * Requires a ready catalog: check `useWorkspaceNameAvailability` and mount
 * this hook's consumer only for `'ready'`.
 *
 * Recent is the catalog's cross-location collection and includes both Draft
 * and Project files after bootstrap records the current user's visit.
 * Unknown deep links remain a display-only `Untitled` fallback: this hook never
 * creates metadata as a side effect of reading or renaming.
 */
export function useWorkspaceName(workspaceId: string | null): {
  name: string;
  /**
   * The catalog has not answered yet: neither the workspace's own record nor,
   * for a project file, the project that heads its crumb. `name` is then only
   * the `Untitled` fallback, which a bar must not show: a wrong name flashing
   * before the real one reads as the file being renamed.
   */
  pending: boolean;
  rename: (next: string) => void;
  /** The project the workspace lives in: `null` for Drafts or while loading.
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
  const renaming = useRenameWorkspaceMutation();
  const { mutate: renameWorkspace } = renaming;
  const rename = useCallback(
    (next: string) => {
      if (id) renameWorkspace({ id, name: next });
    },
    [id, renameWorkspace],
  );

  const pending =
    (id !== null && workspace.isPending) ||
    (location?.kind === 'project' && projects.isPending);
  // A new name stands from the moment it is given: the record answers only after the catalog
  // has written it and been read again, and the old name would show in between.
  const given =
    renaming.variables?.id === id &&
    (renaming.isPending ||
      (renaming.isSuccess && workspace.dataUpdatedAt <= renaming.submittedAt))
      ? renaming.variables?.name
      : undefined;
  return {
    name: given ?? (workspace.data?.name || 'Untitled'),
    pending,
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
