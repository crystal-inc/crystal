import type { ReactNode } from 'react';
import type { TeamId } from '@repo/workspace';
import {
  useCurrentTeam,
  useRecentWorkspaces,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { CollectionEmpty } from '../workspace-collection/CollectionEmpty';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/CollectionPage';
import { WorkspaceCard } from '../workspace-collection/WorkspaceCard';
import { WorkspaceGrid } from '../workspace-collection/WorkspaceGrid';

const TITLE_ID = 'recent-collection-title';

function RecentFrame({ children }: { children: ReactNode }) {
  return (
    <CollectionPage.Frame aria-label='Recent workspace collection'>
      <CollectionPage.Header>
        <h1
          id={TITLE_ID}
          className='font-display text-display font-medium leading-tight text-foreground'
        >
          Recent
        </h1>
      </CollectionPage.Header>
      <CollectionPage.Toolbar aria-label='Recent actions' />
      {children}
    </CollectionPage.Frame>
  );
}

function RecentWorkspaces({ teamId }: { teamId: TeamId }) {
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

export function RecentPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <RecentFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Recent' />
        </CollectionPage.Content>
      </RecentFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <RecentFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Recent'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </RecentFrame>
    );
  }

  return <RecentWorkspaces teamId={currentTeam.data.id} />;
}
