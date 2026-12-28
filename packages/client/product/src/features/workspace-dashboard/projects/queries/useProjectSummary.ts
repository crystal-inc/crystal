import { useState } from 'react';
import type { ProjectId, TeamId, WorkspaceLocation } from '@repo/workspace';
import {
  type ResourceOrigin,
  useProjects,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useDefaultTeam } from '@/features/teams/queries/useDefaultTeam';
import { useProjectRoute } from './useProjectRoute';

/** What the dashboard's bar needs of the open project, from a local or a hosted catalog alike. */
export interface ProjectSummary {
  readonly name: string;
  readonly teamId: TeamId;
  readonly location: WorkspaceLocation;
  readonly origin?: ResourceOrigin;
  /** The project lets this account add files. */
  readonly canCreate: boolean;
  /** Its access is being read again: creation waits, without being taken away. */
  readonly refreshing: boolean;
}

/**
 * The open project as the bar shows it (its name, where new files go, and whether they may) or
 * `null` while it loads or when it cannot be read; the page itself reports why.
 */
export function useProjectSummary(
  projectId: ProjectId,
  linkId?: string,
): ProjectSummary | null {
  const current = useCurrentProjectSummary(projectId, linkId);
  // A catalog refresh (a file was just created or imported) briefly reads no
  // project. The bar keeps what it last knew of THIS project meanwhile, so its
  // controls, and an importer's run inside them, are not unmounted.
  const [last, setLast] = useState<ProjectSummary | null>(current);
  if (current && current !== last && !sameSummary(current, last))
    setLast(current);
  if (current) return current;
  return last &&
    last.location.kind === 'project' &&
    last.location.projectId === projectId
    ? last
    : null;
}

function sameSummary(a: ProjectSummary, b: ProjectSummary | null): boolean {
  return (
    b !== null &&
    a.name === b.name &&
    a.teamId === b.teamId &&
    a.canCreate === b.canCreate &&
    a.refreshing === b.refreshing &&
    a.origin === b.origin &&
    a.location.kind === b.location.kind &&
    a.location.kind === 'project' &&
    b.location.kind === 'project' &&
    a.location.projectId === b.location.projectId
  );
}

function useCurrentProjectSummary(
  projectId: ProjectId,
  linkId?: string,
): ProjectSummary | null {
  const { hosted } = useWorkspaceCatalog();
  const isHosted = hosted?.version === 2;
  const route = useProjectRoute(projectId, linkId);
  const { team } = useDefaultTeam();
  const localTeamId = isHosted ? null : (team?.id ?? null);
  const projects = useProjects(localTeamId);

  if (isHosted) {
    const project = route.data?.project;
    if (!project) return null;
    const teamId = project.teamId as TeamId;
    return {
      name: project.name,
      teamId,
      location: { kind: 'project', teamId, projectId },
      origin: route.data?.origin,
      canCreate: project.capabilities.canCreateChild,
      refreshing: route.isFetching,
    };
  }
  const project = projects.data?.find(
    (candidate) =>
      candidate.id === projectId &&
      candidate.teamId === localTeamId &&
      candidate.trashedAt === null,
  );
  if (!project || !localTeamId) return null;
  return {
    name: project.name,
    teamId: localTeamId,
    location: { kind: 'project', teamId: localTeamId, projectId },
    canCreate: true,
    refreshing: false,
  };
}
