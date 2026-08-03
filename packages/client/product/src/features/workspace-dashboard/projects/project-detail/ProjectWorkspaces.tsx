import { Button } from '@repo/ui-kit/buttons/Button';
import type { Project, TeamId, WorkspaceLocation } from '@repo/workspace';
import {
  useCreateWorkspaceMutation,
  useWorkspaceCollection,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionEmpty } from '../../workspace-collection/CollectionEmpty';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { CollectionPage } from '../../workspace-collection/collection-page';
import { CreateWorkspaceError } from '../../workspace-collection/CreateWorkspaceError';
import { ProjectCollectionFrame } from './ProjectCollectionFrame';
import { ProjectWorkspaceActions } from './ProjectWorkspaceActions';
import { ProjectWorkspaceGrid } from './ProjectWorkspaceGrid';

export function ProjectWorkspaces({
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
    <ProjectWorkspaceActions
      location={location}
      createPending={createMutation.isPending}
      onCreate={handleCreate}
      onImported={openEditor}
    />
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
        <ProjectWorkspaceGrid
          projectName={project.name}
          workspaces={visibleWorkspaces}
          onNavigate={openEditor}
        />
      </CollectionPage.Content>
    </ProjectCollectionFrame>
  );
}
