import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { ProjectId, TeamId } from '@repo/workspace';
import { useProjects } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionEmpty } from '../../workspace-collection/CollectionEmpty';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { CollectionPage } from '../../workspace-collection/collection-page';
import { CreateProjectDialog } from '../create-project/CreateProjectDialog';
import { ProjectCard } from './ProjectCard';
import { ProjectGrid } from './ProjectGrid';

export function ProjectsList({ teamId }: { teamId: TeamId }) {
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
      <CollectionPage.Frame aria-label='Projects collection'>
        <CollectionPage.Toolbar aria-label='Projects actions'>
          {createAction}
        </CollectionPage.Toolbar>
        <CollectionPage.Content>
          <CollectionLoading name='Projects' label='Loading Projects' />
        </CollectionPage.Content>
        {dialog}
      </CollectionPage.Frame>
    );
  }

  if (projects.isError) {
    return (
      <CollectionPage.Frame aria-label='Projects collection'>
        <CollectionPage.Toolbar aria-label='Projects actions'>
          {createAction}
        </CollectionPage.Toolbar>
        <CollectionPage.Content>
          <CollectionError
            title='Projects'
            onRetry={() => void projects.refetch()}
          />
        </CollectionPage.Content>
        {dialog}
      </CollectionPage.Frame>
    );
  }

  const visibleProjects = projects.data.filter(
    (project) => project.teamId === teamId && project.trashedAt === null,
  );
  if (visibleProjects.length === 0) {
    return (
      <CollectionPage.Frame aria-label='Projects collection'>
        <CollectionPage.Toolbar aria-label='Projects actions'>
          {createAction}
        </CollectionPage.Toolbar>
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
      </CollectionPage.Frame>
    );
  }

  return (
    <CollectionPage.Frame aria-label='Projects collection'>
      <CollectionPage.Toolbar aria-label='Projects actions'>
        {createAction}
      </CollectionPage.Toolbar>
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
    </CollectionPage.Frame>
  );
}
