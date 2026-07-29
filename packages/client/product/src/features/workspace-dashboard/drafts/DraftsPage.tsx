import type { ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Plus } from '@repo/ui-kit/icons';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { TeamId, WorkspaceLocation } from '@repo/workspace';
import { ImportFigButton } from '@/features/figma-import';
import {
  createWorkspace,
  useCurrentTeam,
  useDraftWorkspaces,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { ImportFromWebButton } from '@/features/web-import';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionEmpty } from '../workspace-collection/CollectionEmpty';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/CollectionPage';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';

const TITLE_ID = 'drafts-collection-title';

interface DraftFrameProps {
  actions?: ReactNode;
  children: ReactNode;
}

function DraftFrame({ actions, children }: DraftFrameProps) {
  return (
    <CollectionPage.Frame aria-label='Drafts workspace collection'>
      <CollectionPage.Header>
        <h1
          id={TITLE_ID}
          className='font-display text-display font-medium leading-tight text-foreground'
        >
          Drafts
        </h1>
      </CollectionPage.Header>
      <CollectionPage.Toolbar aria-label='Drafts actions'>
        {actions}
      </CollectionPage.Toolbar>
      {children}
    </CollectionPage.Frame>
  );
}

function DraftWorkspaces({ teamId }: { teamId: TeamId }) {
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  const { navigate } = useNavigation();
  const location: WorkspaceLocation = {
    kind: 'draft',
    teamId,
    ownerId: identity.userId,
  };
  const drafts = useDraftWorkspaces(teamId);
  const createMutation = useMutation({
    ...mutationOptions,
    mutationFn: () => createWorkspace({ catalog, location }),
  });

  const openEditor = (workspaceId: string) =>
    navigate({ screen: 'editor', workspaceId });
  const handleCreate = () => {
    createMutation.mutate(undefined, {
      onSuccess: (workspace) => openEditor(workspace.id),
    });
  };
  const createAction = (
    <Button
      variant='primary'
      icon={<Plus aria-hidden='true' size={15} />}
      disabled={createMutation.isPending}
      onClick={handleCreate}
    >
      Create Workspace
    </Button>
  );
  const actions = (
    <>
      {createAction}
      <ImportFigButton onImported={openEditor} location={location} />
      <ImportFromWebButton onImported={openEditor} location={location}>
        Import from web
      </ImportFromWebButton>
    </>
  );

  if (drafts.isPending) {
    return (
      <DraftFrame actions={actions}>
        <CollectionPage.Content>
          {createMutation.isError ? (
            <CreateError />
          ) : (
            <CollectionLoading name='Drafts' />
          )}
        </CollectionPage.Content>
      </DraftFrame>
    );
  }

  if (drafts.isError) {
    return (
      <DraftFrame actions={actions}>
        <CollectionPage.Content>
          <CollectionError
            title='Drafts'
            onRetry={() => void drafts.refetch()}
          />
        </CollectionPage.Content>
      </DraftFrame>
    );
  }

  if (drafts.data.length === 0) {
    return (
      <DraftFrame actions={actions}>
        {createMutation.isError ? <CreateError /> : null}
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
      </DraftFrame>
    );
  }

  return (
    <DraftFrame actions={actions}>
      {createMutation.isError ? <CreateError /> : null}
      <CollectionPage.Content>
        <WorkspaceGrid aria-label='Draft workspaces'>
          {drafts.data.map((workspace) => (
            <WorkspaceCard
              key={workspace.id}
              workspace={workspace}
              actionSurface={{ kind: 'drafts' }}
              onNavigate={openEditor}
            />
          ))}
        </WorkspaceGrid>
      </CollectionPage.Content>
    </DraftFrame>
  );
}

function CreateError() {
  return (
    <p
      role='alert'
      className='mt-3 shrink-0 rounded-xl bg-editor-surface p-3 text-section-label text-foreground'
    >
      Couldn&apos;t create workspace. Try again.
    </p>
  );
}

export function DraftsPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <DraftFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Drafts' />
        </CollectionPage.Content>
      </DraftFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <DraftFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Drafts'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </DraftFrame>
    );
  }

  return <DraftWorkspaces teamId={currentTeam.data.id} />;
}
