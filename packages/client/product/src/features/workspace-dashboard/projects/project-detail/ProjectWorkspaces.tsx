import { Button } from '@repo/ui-kit/buttons/Button';
import type { Project, TeamId, WorkspaceLocation } from '@repo/workspace';
import { useCrystalDropZone, useCrystalImport } from '@/features/crystal-file';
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
  const crystalImport = useCrystalImport(location, openEditor);
  const drop = useCrystalDropZone(
    (files) => void crystalImport.importFile(files[0]!),
  );
  const frameProps = {
    'aria-label': `${project.name} workspace collection`,
    'data-drop-active': drop.active,
    className: drop.active ? 'ring-2 ring-accent/40' : undefined,
    ...drop.handlers,
  };
  const actions = (
    <ProjectWorkspaceActions
      location={location}
      createPending={createMutation.isPending}
      crystalImport={crystalImport}
      onCreate={handleCreate}
      onImported={openEditor}
    />
  );

  if (workspaces.isPending) {
    return (
      <CollectionPage.Frame {...frameProps}>
        <CollectionPage.Toolbar aria-label={`${project.name} actions`}>
          <h1 className='min-w-0 flex-1 truncate text-title font-medium text-foreground'>
            {project.name}
          </h1>
          {actions}
        </CollectionPage.Toolbar>
        {createMutation.isError ? <CreateWorkspaceError /> : null}
        <CollectionPage.Content>
          <CollectionLoading name={project.name} />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (workspaces.isError) {
    return (
      <CollectionPage.Frame {...frameProps}>
        <CollectionPage.Toolbar aria-label={`${project.name} actions`}>
          <h1 className='min-w-0 flex-1 truncate text-title font-medium text-foreground'>
            {project.name}
          </h1>
          {actions}
        </CollectionPage.Toolbar>
        {createMutation.isError ? <CreateWorkspaceError /> : null}
        <CollectionPage.Content>
          <CollectionError
            title={project.name}
            onRetry={() => void workspaces.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  const visibleWorkspaces = workspaces.data.filter(
    (workspace) => workspace.trashedAt === null,
  );
  if (visibleWorkspaces.length === 0) {
    return (
      <CollectionPage.Frame {...frameProps}>
        <CollectionPage.Toolbar aria-label={`${project.name} actions`}>
          <h1 className='min-w-0 flex-1 truncate text-title font-medium text-foreground'>
            {project.name}
          </h1>
          {actions}
        </CollectionPage.Toolbar>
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
      </CollectionPage.Frame>
    );
  }

  return (
    <CollectionPage.Frame {...frameProps}>
      <CollectionPage.Toolbar aria-label={`${project.name} actions`}>
        {actions}
      </CollectionPage.Toolbar>
      {createMutation.isError ? <CreateWorkspaceError /> : null}
      <CollectionPage.Content>
        <ProjectWorkspaceGrid
          projectName={project.name}
          workspaces={visibleWorkspaces}
          onNavigate={openEditor}
        />
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
