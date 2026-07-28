import type { MouseEvent } from 'react';
import type { Project, ProjectId, TeamId } from '@repo/workspace';
import { useWorkspaceCollection } from '@/features/workspace-catalog';
import { routeToPath } from '@/navigation/routes';
import { previewStyle } from '@/shared/utils/workspaceGradient';

interface ProjectCardProps {
  project: Project;
  teamId: TeamId;
  onNavigate: (projectId: ProjectId) => void;
}

function workspaceCountLabel(count: number): string {
  if (count === 0) return 'No workspaces';
  return `${count} ${count === 1 ? 'workspace' : 'workspaces'}`;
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
        <div className='relative aspect-[16/10] overflow-hidden rounded-2xl bg-editor-control ring-1 ring-foreground/[0.06]'>
          {workspaces.isPending ? (
            <div
              role='status'
              aria-label={`Loading ${project.name} workspace previews`}
              className='absolute inset-0 animate-pulse bg-editor-control motion-reduce:animate-none'
            />
          ) : workspaces.isError ? (
            <div className='absolute inset-0 flex items-center justify-center px-4 text-center text-section-label text-foreground-muted'>
              Workspace preview unavailable
            </div>
          ) : visibleWorkspaces.length === 0 ? (
            <div
              aria-hidden='true'
              className='absolute inset-0'
              style={previewStyle(project.id)}
            >
              <span className='absolute inset-0 flex items-center justify-center font-display text-display-lg font-medium text-white/55'>
                {project.name.trim().charAt(0).toUpperCase() || 'P'}
              </span>
            </div>
          ) : (
            <div
              aria-hidden='true'
              className='absolute inset-0 flex gap-px bg-editor-surface p-2'
            >
              {visibleWorkspaces.map((workspace) => (
                <div
                  key={workspace.id}
                  aria-hidden='true'
                  className='min-w-0 flex-1 rounded-lg'
                  style={previewStyle(workspace.id)}
                />
              ))}
            </div>
          )}
          <div
            aria-hidden='true'
            className='pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent'
          />
        </div>

        <div className='mt-2.5 min-w-0 px-0.5'>
          <p className='truncate font-display text-title font-medium text-foreground'>
            {project.name}
          </p>
          <p className='truncate text-label text-foreground-subtle'>
            {workspaces.isPending
              ? 'Loading workspaces…'
              : workspaces.isError
                ? 'Preview unavailable'
                : countLabel}
          </p>
          {!workspaces.isPending &&
          !workspaces.isError &&
          visibleWorkspaces.length > 0 ? (
            <span className='sr-only'>
              {`Workspaces: ${visibleWorkspaces.map(({ name }) => name).join(', ')}`}
            </span>
          ) : null}
        </div>
      </a>
    </li>
  );
}
