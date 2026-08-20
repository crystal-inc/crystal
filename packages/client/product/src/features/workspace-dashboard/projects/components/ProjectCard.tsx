import type { MouseEvent } from 'react';
import type {
  Project,
  ProjectId,
  TeamId,
  WorkspaceLocation,
} from '@repo/workspace';
import {
  useCreateWorkspaceMutation,
  useWorkspaceCollection,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { routeToPath } from '@/navigation/routes';
import { ProjectMetadata } from './project-card/ProjectMetadata';
import { ProjectPreview } from './project-card/ProjectPreview';
import { workspaceCountLabel } from './project-card/workspaceCountLabel';

interface ProjectCardProps {
  project: Project;
  teamId: TeamId;
  onNavigate: (projectId: ProjectId) => void;
}

/** A click the browser should keep — new tab, new window, download. */
function handedToTheBrowser(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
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
  const { navigate } = useNavigation();
  const location: WorkspaceLocation = {
    kind: 'project',
    teamId,
    projectId: project.id,
  };
  const createMutation = useCreateWorkspaceMutation(location);

  const visibleWorkspaces =
    workspaces.data?.filter((workspace) => workspace.trashedAt === null) ?? [];
  const countLabel = workspaceCountLabel(visibleWorkspaces.length);
  const linkSummary = workspaces.isPending
    ? 'workspace preview loading'
    : workspaces.isError
      ? 'workspace preview unavailable'
      : countLabel.toLowerCase();
  const projectRoute = { screen: 'project' as const, projectId: project.id };
  const editorRoute = (workspaceId: string) =>
    ({ screen: 'editor' as const, workspaceId });

  const openProject = (event: MouseEvent<HTMLAnchorElement>) => {
    if (handedToTheBrowser(event)) return;
    event.preventDefault();
    onNavigate(project.id);
  };

  return (
    // The card is a container, not one link: each slot in the tile leads
    // somewhere of its own, and the add button could not live inside a link at
    // all. The project's own link is the name below.
    <li className='group min-w-0'>
      <ProjectPreview
        error={workspaces.isError}
        loading={workspaces.isPending}
        project={project}
        workspaces={visibleWorkspaces}
        actions={{
          projectHref: routeToPath(projectRoute),
          onOpenProject: openProject,
          workspaceHref: (workspaceId) => routeToPath(editorRoute(workspaceId)),
          onOpenWorkspace: (workspaceId, event) => {
            if (handedToTheBrowser(event)) return;
            event.preventDefault();
            navigate(editorRoute(workspaceId));
          },
          onCreate: () => {
            createMutation.mutate(undefined, {
              onSuccess: (workspace) => navigate(editorRoute(workspace.id)),
            });
          },
          createPending: createMutation.isPending,
        }}
      />
      <a
        href={routeToPath(projectRoute)}
        onClick={openProject}
        aria-label={`Open ${project.name}, ${linkSummary}`}
        className='block min-w-0 rounded-md transition-transform active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
      >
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
