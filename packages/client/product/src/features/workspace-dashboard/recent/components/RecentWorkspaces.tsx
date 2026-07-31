import type { TeamId } from '@repo/workspace';
import { useRecentWorkspaces } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionEmpty } from '../../workspace-collection/CollectionEmpty';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { CollectionPage } from '../../workspace-collection/collection-page';
import { WorkspaceCard } from '../../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../../workspace-collection/WorkspaceGrid';
import { RecentFrame } from './RecentFrame';

export function RecentWorkspaces({ teamId }: { teamId: TeamId }) {
  const { navigate } = useNavigation();
  const recent = useRecentWorkspaces(teamId);

  if (recent.isPending) {
    return (
      <RecentFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Recent' />
        </CollectionPage.Content>
      </RecentFrame>
    );
  }

  if (recent.isError) {
    return (
      <RecentFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Recent'
            onRetry={() => void recent.refetch()}
          />
        </CollectionPage.Content>
      </RecentFrame>
    );
  }

  if (recent.data.length === 0) {
    return (
      <RecentFrame>
        <CollectionPage.Empty>
          <CollectionEmpty
            title='No recently opened workspaces'
            description='Workspaces you open will appear here.'
          />
        </CollectionPage.Empty>
      </RecentFrame>
    );
  }

  return (
    <RecentFrame>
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
    </RecentFrame>
  );
}
