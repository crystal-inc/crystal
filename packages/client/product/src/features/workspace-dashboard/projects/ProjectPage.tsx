import { ProjectEmptyState } from './ProjectHeader';
import {
  CrystalImportOutcome,
  useCrystalDropZone,
} from '@/features/crystal-file';
import { useTrashProject } from './mutations/useTrashProject';
import {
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
import { useCatalogNavigation } from '@/features/workspace-catalog';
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
  const { navigate } = useCatalogNavigation();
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
      {/* The name, New file and Import are in the bar above, as on every other
          page; only the project's own options stay with it. */}
      <div className='flex flex-col gap-2 px-6 pt-6 empty:hidden'>
        <CrystalImportOutcome
          importer={importer}
          disabled={query.isFetching || query.isError}
        />
      </div>
      {query.data ? (
        <HostedProjectActions
          key={JSON.stringify([hosted?.scope.key, projectId, linkId ?? null])}
          project={query.data.project}
          disabled={query.isFetching || query.isError}
        />
      ) : null}

      <CollectionPage.Content>
        {query.isPending ? (
          <CollectionLoading name='Project' />
        ) : query.isError ? (
          <AccessRequestScreen
            resource={{ kind: 'project', id: projectId }}
            onRetry={() => void query.refetch()}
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

/** The project's own options; New file and Import are the bar's. */
function HostedProjectActions({
  project,
  disabled,
}: {
  project: ProjectRecord;
  disabled: boolean;
}) {
  const [dialog, setDialog] = useState<'settings' | 'move' | null>(null);
  const { trash, element } = useTrashProject(project);
  const hasOptions =
    project.capabilities.canEdit ||
    project.capabilities.canManageAccess ||
    project.capabilities.canTransfer ||
    project.capabilities.canTrash;
  if (!hasOptions) return null;
  return (
    <div
      role='toolbar'
      aria-label='Project actions'
      className='flex shrink-0 flex-wrap items-center gap-2 px-6 pt-6'
    >
      {hasOptions ? (
        <ContextMenu appearance='toolbar'>
          <ContextMenu.ButtonTrigger
            label='Project options'
            disabled={disabled || trash.isPending}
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
