import { ProjectWorkspaceActions } from './project-detail/ProjectWorkspaceActions';
import {
  CommittedWorkspaceError,
  CommittedWorkspaceRecovery,
  useCreateWorkspaceMutation,
} from '@/features/workspace-catalog';
import {
  useCrystalDropZone,
  type CrystalImporter,
} from '@/features/crystal-file';
import { useTrashProject } from './mutations/useTrashProject';
import {
  type ResourceOrigin,
  useCurrentTeam,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { ShareDialog } from '@/features/sharing/ui/ShareDialog';
import { useState } from 'react';

import { Button } from '@repo/ui-kit/buttons/Button';
import { type ProjectRecord } from '@repo/api-contracts';

import { useCrystalImport } from '@/features/crystal-file/useCrystalImport';
import { ProjectSettingsDialog } from './ProjectSettingsDialog';
import { TransferResourceDialog } from '../resource-transfer/TransferResourceDialog';

import { AccessRequestScreen } from '@/features/sharing/ui/AccessRequestScreen';
import { useProjectRoute } from './queries/useProjectRoute';
import { useNavigation } from '@/navigation/RouterProvider';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';
import { type ProjectId } from '@repo/workspace';

import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { CurrentTeamProject } from './project-detail/CurrentTeamProject';

export function ProjectPage({
  projectId,
  linkId,
}: {
  projectId: ProjectId;
  linkId?: string;
}) {
  const { hosted } = useWorkspaceCatalog();
  return hosted?.version === 2 ? (
    <HostedProjectPage
      key={`${projectId}:${linkId ?? ''}`}
      projectId={projectId}
      linkId={linkId}
    />
  ) : (
    <LocalProjectPage projectId={projectId} />
  );
}
function HostedProjectPage({
  projectId,
  linkId,
}: {
  projectId: ProjectId;
  linkId?: string;
}) {
  const query = useProjectRoute(projectId, linkId);
  const { hosted } = useWorkspaceCatalog();
  const { navigate } = useNavigation();
  const importer = useCrystalImport(
    {
      kind: 'project',
      projectId,
      teamId: query.data?.project.teamId as import('@repo/workspace').TeamId,
    },
    (workspaceId) => navigate({ screen: 'editor', workspaceId }),
    query.data?.origin,
  );
  const drop = useCrystalDropZone((files) => {
    if (query.data?.project.capabilities.canCreateChild && !query.isFetching)
      void importer.importFile(files[0]!);
  });
  return (
    <CollectionPage.Frame
      aria-label='Project workspace collection'
      {...drop.handlers}
      data-drop-active={drop.active}
    >
      <CollectionPage.Toolbar aria-label='Project actions'>
        <h1 className='text-title font-medium'>
          {query.isError ? 'Project' : (query.data?.project.name ?? 'Project')}
        </h1>
        {!query.isError && query.data ? (
          <HostedProjectActions
            key={JSON.stringify([hosted?.scope.key, projectId, linkId ?? null])}
            importer={importer}
            project={query.data.project}
            origin={query.data.origin}
            disabled={query.isFetching}
          />
        ) : null}
      </CollectionPage.Toolbar>
      <CollectionPage.Content>
        {query.isPending ? (
          <CollectionLoading name='Project' />
        ) : query.isError ? (
          <AccessRequestScreen
            resource={{ kind: 'project', id: projectId }}
            onRetry={() => void query.refetch()}
            onBack={() => navigate({ screen: 'dashboard' })}
          />
        ) : query.data.workspaces.length === 0 ? (
          <p className='text-label text-foreground-muted'>
            No workspaces in this project yet.
          </p>
        ) : (
          <WorkspaceGrid aria-label={`${query.data.project.name} workspaces`}>
            {query.data.workspaces.map((workspace) => (
              <WorkspaceCard
                key={workspace.id}
                workspace={workspace}
                actionSurface={{ kind: 'project' }}
                onNavigate={(workspaceId) =>
                  navigate({
                    screen: 'editor',
                    workspaceId,
                    ...(query.data.linkId ? { linkId: query.data.linkId } : {}),
                  })
                }
              />
            ))}
          </WorkspaceGrid>
        )}
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
function LocalProjectPage({ projectId }: { projectId: ProjectId }) {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <CollectionPage.Frame aria-label='Project workspace collection'>
        <CollectionPage.Toolbar aria-label='Project actions' />
        <CollectionPage.Content>
          <CollectionLoading name='Project' />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <CollectionPage.Frame aria-label='Project workspace collection'>
        <CollectionPage.Toolbar aria-label='Project actions' />
        <CollectionPage.Content>
          <CollectionError
            title='Project'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  return (
    <CurrentTeamProject projectId={projectId} teamId={currentTeam.data.id} />
  );
}

function HostedProjectActions({
  project,
  origin,
  disabled,
  importer,
}: {
  project: ProjectRecord;
  importer: CrystalImporter;
  origin: ResourceOrigin;
  disabled: boolean;
}) {
  const { navigate } = useNavigation();
  const [dialog, setDialog] = useState<'settings' | 'move' | 'share' | null>(
    null,
  );
  const { captureNavigation } = useNavigation();
  const location = {
    kind: 'project' as const,
    projectId: project.id as ProjectId,
    teamId: project.teamId as import('@repo/workspace').TeamId,
  };
  const create = useCreateWorkspaceMutation(location, origin);
  const incomplete =
    create.error instanceof CommittedWorkspaceError ? create.error : null;
  const { trash, element } = useTrashProject(project);
  return (
    <div className='flex flex-wrap items-center gap-2'>
      {project.capabilities.canCreateChild ? (
        <>
          <ProjectWorkspaceActions
            location={location}
            origin={origin}
            disabled={disabled || !!incomplete}
            createPending={create.isPending}
            crystalImport={importer}
            onImported={(workspaceId) =>
              navigate({
                screen: 'editor',
                workspaceId,
                ...(origin.linkId ? { linkId: origin.linkId } : {}),
              })
            }
            onCreate={() => {
              const currentNavigation = captureNavigation();
              create.mutate(undefined, {
                onSuccess: (child) =>
                  currentNavigation({
                    screen: 'editor',
                    workspaceId: child.id,
                    ...(origin.linkId ? { linkId: origin.linkId } : {}),
                  }),
              });
            }}
          />
          {incomplete ? (
            <CommittedWorkspaceRecovery
              error={incomplete}
              anotherLabel='Create another file'
              onAnother={() => create.reset()}
            />
          ) : null}
        </>
      ) : null}
      {project.capabilities.canView ? (
        <Button disabled={disabled} onClick={() => setDialog('share')}>
          Share project…
        </Button>
      ) : null}
      {project.capabilities.canEdit || project.capabilities.canManageAccess ? (
        <Button disabled={disabled} onClick={() => setDialog('settings')}>
          Project settings
        </Button>
      ) : null}
      {project.capabilities.canTransfer ? (
        <Button disabled={disabled} onClick={() => setDialog('move')}>
          Move project…
        </Button>
      ) : null}
      {project.capabilities.canTrash ? (
        <Button
          disabled={disabled || trash.isPending}
          onClick={() => void trash.mutateAsync().catch(() => undefined)}
        >
          Move project to trash
        </Button>
      ) : null}
      {trash.isError ? (
        <p role='alert'>Project could not be moved to trash. Try again.</p>
      ) : null}
      {dialog === 'share' ? (
        <ShareDialog
          resource={{ kind: 'project', id: project.id }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'settings' ? (
        <ProjectSettingsDialog
          projectId={project.id}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'move' ? (
        <TransferResourceDialog
          resource={{ kind: 'project', id: project.id }}
          onClose={() => setDialog(null)}
          onTransferred={() => {
            setDialog(null);
          }}
        />
      ) : null}
      {element}
    </div>
  );
}
