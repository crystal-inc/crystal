import { Button } from '@repo/ui-kit/buttons/Button';
import type { TeamId, WorkspaceLocation } from '@repo/workspace';
import {
  useCreateWorkspaceMutation,
  useDraftWorkspaces,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionEmpty } from '../../workspace-collection/CollectionEmpty';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { CollectionPage } from '../../workspace-collection/collection-page';
import { CreateWorkspaceError } from '../../workspace-collection/CreateWorkspaceError';
import { DraftWorkspaceActions } from './DraftWorkspaceActions';
import { DraftWorkspaceGrid } from './DraftWorkspaceGrid';

export function DraftWorkspaces({ teamId }: { teamId: TeamId }) {
  const { identity } = useWorkspaceCatalog();
  const { navigate } = useNavigation();
  const location: WorkspaceLocation = {
    kind: 'draft',
    teamId,
    ownerId: identity.userId,
  };
  const drafts = useDraftWorkspaces(teamId);
  const createMutation = useCreateWorkspaceMutation(location);
  const openEditor = (workspaceId: string) =>
    navigate({ screen: 'editor', workspaceId });
  const handleCreate = () => {
    createMutation.mutate(undefined, {
      onSuccess: (workspace) => openEditor(workspace.id),
    });
  };
  const actions = (
    <DraftWorkspaceActions
      location={location}
      createPending={createMutation.isPending}
      onCreate={handleCreate}
      onImported={openEditor}
    />
  );

  if (drafts.isPending) {
    return (
      <CollectionPage.Frame aria-label='Drafts workspace collection'>
        <CollectionPage.Toolbar aria-label='Drafts actions'>
          {actions}
        </CollectionPage.Toolbar>
        <CollectionPage.Content>
          {createMutation.isError ? (
            <CreateWorkspaceError />
          ) : (
            <CollectionLoading name='Drafts' />
          )}
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (drafts.isError) {
    return (
      <CollectionPage.Frame aria-label='Drafts workspace collection'>
        <CollectionPage.Toolbar aria-label='Drafts actions'>
          {actions}
        </CollectionPage.Toolbar>
        <CollectionPage.Content>
          <CollectionError
            title='Drafts'
            onRetry={() => void drafts.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (drafts.data.length === 0) {
    return (
      <CollectionPage.Frame aria-label='Drafts workspace collection'>
        <CollectionPage.Toolbar aria-label='Drafts actions'>
          {actions}
        </CollectionPage.Toolbar>
        {createMutation.isError ? <CreateWorkspaceError /> : null}
        <CollectionPage.Empty>
          <CollectionEmpty
            title='No drafts yet'
            description='Create a workspace or import a design to get started.'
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
    <CollectionPage.Frame aria-label='Drafts workspace collection'>
      <CollectionPage.Toolbar aria-label='Drafts actions'>
        {actions}
      </CollectionPage.Toolbar>
      {createMutation.isError ? <CreateWorkspaceError /> : null}
      <CollectionPage.Content>
        <DraftWorkspaceGrid workspaces={drafts.data} onNavigate={openEditor} />
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
