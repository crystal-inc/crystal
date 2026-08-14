import type { ProjectId, TeamId } from '@repo/workspace';
import { useProjects } from '@/features/workspace-catalog';
import { RouteHeading } from './RouteHeading';

export function ResolvedProjectTitle({
  projectId,
  teamId,
}: {
  projectId: ProjectId;
  teamId: TeamId;
}) {
  const projects = useProjects(teamId);
  const project = projects.data?.find(
    (candidate) =>
      candidate.id === projectId &&
      candidate.teamId === teamId &&
      candidate.trashedAt === null,
  );

  return <RouteHeading>{project?.name ?? 'Project'}</RouteHeading>;
}
