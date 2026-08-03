import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { RecentFrame } from './components/RecentFrame';
import { RecentWorkspaces } from './components/RecentWorkspaces';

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
