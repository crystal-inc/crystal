import { ProjectFileButton } from './CreateFileButton';
import { ProjectHeader, ProjectEmptyState } from './ProjectHeader';
import { ProjectWorkspaceActions } from './project-detail/ProjectWorkspaceActions';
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
import { useState } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';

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
      aria-label='Project file collection'
      {...drop.handlers}
      data-drop-active={drop.active}
    >
      <ProjectHeader
        projectName={
          query.isError ? 'Project' : (query.data?.project.name ?? 'Project')
        }
        teamId={
          !query.isError && query.data
            ? (query.data.project.teamId as import('@repo/workspace').TeamId)
            : undefined
        }
        actions={
          query.data ? (
            <HostedProjectActions
              key={JSON.stringify([
                hosted?.scope.key,
                projectId,
                linkId ?? null,
              ])}
              importer={importer}
              project={query.data.project}
              origin={query.data.origin}
              disabled={query.isFetching || query.isError}
            />
          ) : undefined
        }
      />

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
          <ProjectEmptyState
            canCreate={query.data.project.capabilities.canCreateChild}
          />
        ) : (
          <WorkspaceGrid aria-label={`${query.data.project.name} files`}>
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
      <CollectionPage.Frame aria-label='Project file collection'>
        <CollectionPage.Toolbar aria-label='Project actions' />
        <CollectionPage.Content>
          <CollectionLoading name='Project' />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <CollectionPage.Frame aria-label='Project file collection'>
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
  const [dialog, setDialog] = useState<'settings' | 'move' | null>(null);
  const location = {
    kind: 'project' as const,
    projectId: project.id as ProjectId,
    teamId: project.teamId as import('@repo/workspace').TeamId,
  };
  const [creatingFile, setCreatingFile] = useState(false);
  const { trash, element } = useTrashProject(project);
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <ProjectFileButton
        projectId={project.id as ProjectId}
        linkId={origin.linkId}
        disabled={disabled}
        onBusyChange={setCreatingFile}
      />
      {project.capabilities.canCreateChild ? (
        <ProjectWorkspaceActions
          location={location}
          origin={origin}
          disabled={disabled}
          crystalImport={importer}
          creationAction={null}
          onImported={(workspaceId) =>
            navigate({
              screen: 'editor',
              workspaceId,
              ...(origin.linkId ? { linkId: origin.linkId } : {}),
            })
          }
        />
      ) : null}
      {project.capabilities.canEdit ||
      project.capabilities.canManageAccess ||
      project.capabilities.canTransfer ||
      project.capabilities.canTrash ? (
        <ContextMenu appearance='toolbar'>
          <ContextMenu.ButtonTrigger
            label='Project options'
            disabled={disabled || trash.isPending || creatingFile}
            className='rounded-lg bg-app-control px-3 py-1.5 text-label hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-accent'
          >
            Project options
          </ContextMenu.ButtonTrigger>
          <ContextMenu.Content>
            {project.capabilities.canEdit ||
            project.capabilities.canManageAccess ? (
              <ContextMenu.Item onSelect={() => setDialog('settings')}>
                Project settings
              </ContextMenu.Item>
            ) : null}
            {project.capabilities.canTransfer ? (
              <ContextMenu.Item onSelect={() => setDialog('move')}>
                Move project…
              </ContextMenu.Item>
            ) : null}
            {project.capabilities.canTrash ? (
              <ContextMenu.Item
                destructive
                onSelect={() => void trash.mutateAsync().catch(() => undefined)}
              >
                Move project to trash
              </ContextMenu.Item>
            ) : null}
          </ContextMenu.Content>
        </ContextMenu>
      ) : null}
      {trash.isError ? (
        <p role='alert'>Project could not be moved to trash. Try again.</p>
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
