import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { DraftFrame } from './components/DraftFrame';
import { DraftWorkspaces } from './components/DraftWorkspaces';

export function DraftsPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <DraftFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Drafts' />
        </CollectionPage.Content>
      </DraftFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <DraftFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Drafts'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </DraftFrame>
    );
  }

  return <DraftWorkspaces teamId={currentTeam.data.id} />;
}
