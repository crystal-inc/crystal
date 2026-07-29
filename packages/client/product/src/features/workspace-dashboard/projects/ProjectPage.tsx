import type { MouseEvent, ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type {
  Project,
  ProjectId,
  TeamId,
  WorkspaceLocation,
} from '@repo/workspace';
import { ImportFigButton } from '@/features/figma-import';
import {
  useCreateWorkspaceMutation,
  useCurrentTeam,
  useProjects,
  useWorkspaceCollection,
} from '@/features/workspace-catalog';
import { ImportFromWebButton } from '@/features/web-import';
import { useNavigation } from '@/navigation/RouterProvider';
import { routeToPath } from '@/navigation/routes';
import { CollectionEmpty } from '../workspace-collection/CollectionEmpty';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/CollectionPage';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';

interface ProjectCollectionFrameProps {
  project: Project;
  actions: ReactNode;
  children: ReactNode;
}

function ProjectCollectionFrame({
  project,
  actions,
  children,
}: ProjectCollectionFrameProps) {
  const { navigate } = useNavigation();
  const projectsRoute = { screen: 'projects' as const };
  const handleProjectsClick = (event: MouseEvent<HTMLAnchorElement>) => {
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
    navigate(projectsRoute);
  };

  return (
    <CollectionPage.Frame aria-label={`${project.name} workspace collection`}>
      <CollectionPage.Header>
        <nav aria-label='Breadcrumb' className='min-w-0 flex-1'>
          <ol className='flex min-w-0 list-none items-baseline gap-2 p-0'>
            <li className='shrink-0'>
              <a
                href={routeToPath(projectsRoute)}
                onClick={handleProjectsClick}
                className='text-title text-foreground-muted underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
              >
                Projects
              </a>
            </li>
            <li
              aria-hidden='true'
              className='shrink-0 text-foreground-subtle'
            >
              /
            </li>
            <li className='min-w-0'>
              <h1
                title={project.name}
                className='min-w-0 truncate font-display text-display font-medium leading-tight text-foreground'
              >
                {project.name}
              </h1>
            </li>
          </ol>
        </nav>
      </CollectionPage.Header>
      <CollectionPage.Toolbar aria-label={`${project.name} actions`}>
        {actions}
      </CollectionPage.Toolbar>
      {children}
    </CollectionPage.Frame>
  );
}

function ProjectStatusFrame({ children }: { children: ReactNode }) {
  return (
    <CollectionPage.Frame aria-label='Project workspace collection'>
      <CollectionPage.Header>
        <h1 className='font-display text-display font-medium leading-tight text-foreground'>
          Project
        </h1>
      </CollectionPage.Header>
      <CollectionPage.Toolbar aria-label='Project actions' />
      {children}
    </CollectionPage.Frame>
  );
}

function CreateWorkspaceError() {
  return (
    <p
      role='alert'
      className='mt-3 shrink-0 rounded-xl bg-app-surface p-3 text-section-label text-foreground'
    >
      Couldn&apos;t create workspace. Try again.
    </p>
  );
}

function ProjectWorkspaces({
  project,
  teamId,
}: {
  project: Project;
  teamId: TeamId;
}) {
  const { navigate } = useNavigation();
  const location: WorkspaceLocation = {
    kind: 'project',
    teamId,
    projectId: project.id,
  };
  const workspaces = useWorkspaceCollection({
    kind: 'project',
    teamId,
    projectId: project.id,
  });
  const createMutation = useCreateWorkspaceMutation(location);
  const openEditor = (workspaceId: string) =>
    navigate({ screen: 'editor', workspaceId });
  const handleCreate = () => {
    createMutation.mutate(undefined, {
      onSuccess: (workspace) => openEditor(workspace.id),
    });
  };
  const actions = (
    <>
      <Button
        variant='primary'
        icon={<Plus aria-hidden='true' size={15} />}
        disabled={createMutation.isPending}
        onClick={handleCreate}
      >
        Create Workspace
      </Button>
      <ImportFigButton onImported={openEditor} location={location} />
      <ImportFromWebButton onImported={openEditor} location={location}>
        Import from web
      </ImportFromWebButton>
    </>
  );

  if (workspaces.isPending) {
    return (
      <ProjectCollectionFrame project={project} actions={actions}>
        {createMutation.isError ? <CreateWorkspaceError /> : null}
        <CollectionPage.Content>
          <CollectionLoading name={project.name} />
        </CollectionPage.Content>
      </ProjectCollectionFrame>
    );
  }

  if (workspaces.isError) {
    return (
      <ProjectCollectionFrame project={project} actions={actions}>
        {createMutation.isError ? <CreateWorkspaceError /> : null}
        <CollectionPage.Content>
          <CollectionError
            title={project.name}
            onRetry={() => void workspaces.refetch()}
          />
        </CollectionPage.Content>
      </ProjectCollectionFrame>
    );
  }

  const visibleWorkspaces = workspaces.data.filter(
    (workspace) => workspace.trashedAt === null,
  );
  if (visibleWorkspaces.length === 0) {
    return (
      <ProjectCollectionFrame project={project} actions={actions}>
        {createMutation.isError ? <CreateWorkspaceError /> : null}
        <CollectionPage.Empty>
          <CollectionEmpty
            title='No workspaces yet'
            description='Create a workspace or import a design into this project.'
          >
            <Button onClick={handleCreate} disabled={createMutation.isPending}>
              Create your first workspace
            </Button>
          </CollectionEmpty>
        </CollectionPage.Empty>
      </ProjectCollectionFrame>
    );
  }

  return (
    <ProjectCollectionFrame project={project} actions={actions}>
      {createMutation.isError ? <CreateWorkspaceError /> : null}
      <CollectionPage.Content>
        <WorkspaceGrid aria-label={`${project.name} workspaces`}>
          {visibleWorkspaces.map((workspace) => (
            <WorkspaceCard
              key={workspace.id}
              workspace={workspace}
              actionSurface={{ kind: 'project' }}
              onNavigate={openEditor}
            />
          ))}
        </WorkspaceGrid>
      </CollectionPage.Content>
    </ProjectCollectionFrame>
  );
}

function ProjectNotFound() {
  const { navigate } = useNavigation();
  const projectsRoute = { screen: 'projects' as const };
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
    navigate(projectsRoute);
  };

  return (
    <ProjectStatusFrame>
      <CollectionPage.Content>
        <div
          role='alert'
          className='flex flex-col items-start gap-3 rounded-xl bg-app-surface p-4 text-foreground'
        >
          <h2 className='font-display text-title font-medium'>
            Project not found
          </h2>
          <p className='text-section-label text-foreground-muted'>
            This project doesn&apos;t exist or is no longer available.
          </p>
          <a
            href={routeToPath(projectsRoute)}
            onClick={handleClick}
            className='text-section-label font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
          >
            Back to Projects
          </a>
        </div>
      </CollectionPage.Content>
    </ProjectStatusFrame>
  );
}

function CurrentTeamProject({
  projectId,
  teamId,
}: {
  projectId: ProjectId;
  teamId: TeamId;
}) {
  const projects = useProjects(teamId);

  if (projects.isPending) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Project' />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  if (projects.isError) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Project'
            onRetry={() => void projects.refetch()}
          />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  const project = projects.data.find(
    (candidate) =>
      candidate.id === projectId &&
      candidate.teamId === teamId &&
      candidate.trashedAt === null,
  );
  if (!project) return <ProjectNotFound />;

  return <ProjectWorkspaces project={project} teamId={teamId} />;
}

export function ProjectPage({ projectId }: { projectId: ProjectId }) {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Project' />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Project'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  return (
    <CurrentTeamProject projectId={projectId} teamId={currentTeam.data.id} />
  );
}
