import type { MouseEvent } from 'react';
import type { Project, ProjectId, TeamId } from '@repo/workspace';
import { useWorkspaceCollection } from '@/features/workspace-catalog';
import { routeToPath } from '@/navigation/routes';
import { ProjectMetadata } from './project-card/ProjectMetadata';
import { ProjectPreview } from './project-card/ProjectPreview';
import { workspaceCountLabel } from './project-card/workspaceCountLabel';

interface ProjectCardProps {
  project: Project;
  teamId: TeamId;
  onNavigate: (projectId: ProjectId) => void;
}

export function ProjectCard({ project, teamId, onNavigate }: ProjectCardProps) {
  // This focused query reuses the catalog adapter and TanStack cache. It is an
  // intentional local-first N+1 tradeoff; a future server adapter can aggregate
  // project previews behind the same catalog/query boundary.
  const workspaces = useWorkspaceCollection({
    kind: 'project',
    teamId,
    projectId: project.id,
  });
  const visibleWorkspaces =
    workspaces.data?.filter((workspace) => workspace.trashedAt === null) ?? [];
  const countLabel = workspaceCountLabel(visibleWorkspaces.length);
  const linkSummary = workspaces.isPending
    ? 'workspace preview loading'
    : workspaces.isError
      ? 'workspace preview unavailable'
      : countLabel.toLowerCase();
  const projectRoute = {
    screen: 'project' as const,
    projectId: project.id,
  };

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    onNavigate(project.id);
  };

  return (
    <li className='min-w-0'>
      <a
        href={routeToPath(projectRoute)}
        onClick={handleClick}
        aria-label={`Open ${project.name}, ${linkSummary}`}
        className='block min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
      >
        <ProjectPreview
          error={workspaces.isError}
          loading={workspaces.isPending}
          project={project}
          workspaces={visibleWorkspaces}
        />
        <ProjectMetadata
          error={workspaces.isError}
          loading={workspaces.isPending}
          project={project}
          workspaces={visibleWorkspaces}
        />
      </a>
    </li>
  );
}
