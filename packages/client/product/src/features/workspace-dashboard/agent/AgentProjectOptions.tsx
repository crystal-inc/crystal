import type { TeamId } from '@repo/workspace';
import { useProjects } from '@/features/workspace-catalog';

export function AgentProjectOptions({
  teamId,
  excludeProjectId,
}: {
  teamId: TeamId;
  excludeProjectId?: string;
}) {
  const projects = useProjects(teamId);

  if (projects.isPending) {
    return <option disabled>Loading projects…</option>;
  }

  if (projects.isError) {
    return <option disabled>Projects unavailable</option>;
  }

  return projects.data
    .filter(
      (project) =>
        project.trashedAt === null && project.id !== excludeProjectId,
    )
    .map((project) => (
      <option key={project.id} value={project.id}>
        {project.name}
      </option>
    ));
}
