import { useState, type ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { ProjectId, TeamId } from '@repo/workspace';
import { useCurrentTeam, useProjects } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CreateProjectDialog } from '../projects/CreateProjectDialog';
import { ProjectCard } from '../projects/ProjectCard';
import { ProjectGrid } from '../projects/ProjectGrid';
import { CollectionEmpty } from '../workspace-collection/CollectionEmpty';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/CollectionPage';

interface ProjectsFrameProps {
  actions?: ReactNode;
  children: ReactNode;
}

function ProjectsFrame({ actions, children }: ProjectsFrameProps) {
  return (
    <CollectionPage.Frame aria-label='Projects collection'>
      <CollectionPage.Header>
        <h1 className='font-display text-display font-medium leading-tight text-foreground'>
          Projects
        </h1>
      </CollectionPage.Header>
      <CollectionPage.Toolbar aria-label='Projects actions'>
        {actions}
      </CollectionPage.Toolbar>
      {children}
    </CollectionPage.Frame>
  );
}

function ProjectsList({ teamId }: { teamId: TeamId }) {
  const [creating, setCreating] = useState(false);
  const { navigate } = useNavigation();
  const projects = useProjects(teamId);
  const createAction = (
    <Button
      variant='primary'
      icon={<Plus aria-hidden='true' size={15} />}
      onClick={() => setCreating(true)}
    >
      Create Project
    </Button>
  );
  const dialog = creating ? (
    <CreateProjectDialog
      onClose={() => setCreating(false)}
      onCreated={(projectId) => {
        setCreating(false);
        navigate({ screen: 'project', projectId });
      }}
    />
  ) : null;

  if (projects.isPending) {
    return (
      <ProjectsFrame actions={createAction}>
        <CollectionPage.Content>
          <CollectionLoading name='Projects' label='Loading Projects' />
        </CollectionPage.Content>
        {dialog}
      </ProjectsFrame>
    );
  }

  if (projects.isError) {
    return (
      <ProjectsFrame actions={createAction}>
        <CollectionPage.Content>
          <CollectionError
            title='Projects'
            onRetry={() => void projects.refetch()}
          />
        </CollectionPage.Content>
        {dialog}
      </ProjectsFrame>
    );
  }

  const visibleProjects = projects.data.filter(
    (project) => project.teamId === teamId && project.trashedAt === null,
  );
  if (visibleProjects.length === 0) {
    return (
      <ProjectsFrame actions={createAction}>
        <CollectionPage.Empty>
          <CollectionEmpty
            title='No projects yet'
            description='Create a project to organize related workspaces.'
          >
            <Button onClick={() => setCreating(true)}>
              Create your first project
            </Button>
          </CollectionEmpty>
        </CollectionPage.Empty>
        {dialog}
      </ProjectsFrame>
    );
  }

  return (
    <ProjectsFrame actions={createAction}>
      <CollectionPage.Content>
        <ProjectGrid aria-label='Projects'>
          {visibleProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              teamId={teamId}
              onNavigate={(projectId: ProjectId) =>
                navigate({ screen: 'project', projectId })
              }
            />
          ))}
        </ProjectGrid>
      </CollectionPage.Content>
      {dialog}
    </ProjectsFrame>
  );
}

export function ProjectsPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <ProjectsFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Projects' label='Loading Projects' />
        </CollectionPage.Content>
      </ProjectsFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <ProjectsFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Projects'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </ProjectsFrame>
    );
  }

  return <ProjectsList teamId={currentTeam.data.id} />;
}
