import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { RecentWorkspaces } from './components/RecentWorkspaces';

export function RecentPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <CollectionPage.Frame aria-label='Recent workspace collection'>
        <CollectionPage.Toolbar aria-label='Recent actions' />
        <CollectionPage.Content>
          <CollectionLoading name='Recent' />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <CollectionPage.Frame aria-label='Recent workspace collection'>
        <CollectionPage.Toolbar aria-label='Recent actions' />
        <CollectionPage.Content>
          <CollectionError
            title='Recent'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  return <RecentWorkspaces teamId={currentTeam.data.id} />;
}
