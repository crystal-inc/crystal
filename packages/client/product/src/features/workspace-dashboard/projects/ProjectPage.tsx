import { AccessRequestScreen } from '@/features/sharing/ui/AccessRequestScreen';
import { useProjectRoute } from './core/hooks/useProjectRoute';
import { useNavigation } from '@/navigation/RouterProvider';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';
import type { ProjectId } from '@repo/workspace';
import {
  useCurrentTeam,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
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
  const { navigate } = useNavigation();
  return (
    <CollectionPage.Frame aria-label='Project workspace collection'>
      <CollectionPage.Toolbar aria-label='Project actions'>
        <h1 className='text-title font-medium'>
          {query.isError ? 'Project' : (query.data?.project.name ?? 'Project')}
        </h1>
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
