import type { TeamId } from '@repo/workspace';
import { useRecentWorkspaces } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionEmpty } from '../../workspace-collection/CollectionEmpty';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { CollectionPage } from '../../workspace-collection/collection-page';
import { WorkspaceCard } from '../../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../../workspace-collection/WorkspaceGrid';

export function RecentWorkspaces({ teamId }: { teamId: TeamId }) {
  const { navigate } = useNavigation();
  const recent = useRecentWorkspaces(teamId);

  if (recent.isPending) {
    return (
      <CollectionPage.Frame aria-label='Recent workspace collection'>
        <CollectionPage.Toolbar aria-label='Recent actions' />
        <CollectionPage.Content>
          <CollectionLoading name='Recent' />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (recent.isError) {
    return (
      <CollectionPage.Frame aria-label='Recent workspace collection'>
        <CollectionPage.Toolbar aria-label='Recent actions' />
        <CollectionPage.Content>
          <CollectionError
            title='Recent'
            onRetry={() => void recent.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (recent.data.length === 0) {
    return (
      <CollectionPage.Frame aria-label='Recent workspace collection'>
        <CollectionPage.Toolbar aria-label='Recent actions' />
        <CollectionPage.Empty>
          <CollectionEmpty
            title='No recently opened workspaces'
            description='Workspaces you open will appear here.'
          />
        </CollectionPage.Empty>
      </CollectionPage.Frame>
    );
  }

  return (
    <CollectionPage.Frame aria-label='Recent workspace collection'>
      <CollectionPage.Toolbar aria-label='Recent actions' />
      <CollectionPage.Content>
        <WorkspaceGrid aria-label='Recent workspaces'>
          {recent.data.map((workspace) => (
            <WorkspaceCard
              key={workspace.id}
              workspace={workspace}
              actionSurface={{ kind: 'recent' }}
              onNavigate={(workspaceId) =>
                navigate({ screen: 'editor', workspaceId })
              }
            />
          ))}
        </WorkspaceGrid>
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
