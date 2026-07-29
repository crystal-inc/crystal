import type { ProjectId, TeamId } from '@repo/workspace';
import {
  useCurrentTeam,
  useProjects,
} from '@/features/workspace-catalog';
import type { DashboardRoute } from '@/navigation/routes';

function RouteHeading({ children }: { children: string }) {
  return (
    <h1 className='pointer-events-auto min-w-0 truncate px-3 text-title font-medium text-foreground'>
      {children}
    </h1>
  );
}

function ResolvedProjectTitle({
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

function ProjectRouteTitle({ projectId }: { projectId: ProjectId }) {
  const currentTeam = useCurrentTeam();

  if (!currentTeam.data) {
    return <RouteHeading>Project</RouteHeading>;
  }

  return (
    <ResolvedProjectTitle
      projectId={projectId}
      teamId={currentTeam.data.id}
    />
  );
}

export function WorkspaceRouteTitle({ route }: { route: DashboardRoute }) {
  switch (route.screen) {
    case 'agent':
      return <RouteHeading>Agent</RouteHeading>;
    case 'recent':
      return <RouteHeading>Recent</RouteHeading>;
    case 'drafts':
      return <RouteHeading>Drafts</RouteHeading>;
    case 'projects':
      return <RouteHeading>Projects</RouteHeading>;
    case 'project':
      return <ProjectRouteTitle projectId={route.projectId} />;
  }
}
