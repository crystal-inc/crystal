import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { DraftWorkspaces } from './components/DraftWorkspaces';

export function DraftsPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <CollectionPage.Frame aria-label='Drafts workspace collection'>
        <CollectionPage.Toolbar aria-label='Drafts actions' />
        <CollectionPage.Content>
          <CollectionLoading name='Drafts' />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <CollectionPage.Frame aria-label='Drafts workspace collection'>
        <CollectionPage.Toolbar aria-label='Drafts actions' />
        <CollectionPage.Content>
          <CollectionError
            title='Drafts'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  return <DraftWorkspaces teamId={currentTeam.data.id} />;
}
