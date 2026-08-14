import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { ProjectsList } from './components/ProjectsList';

export function ProjectsPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <CollectionPage.Frame aria-label='Projects collection'>
        <CollectionPage.Toolbar aria-label='Projects actions' />
        <CollectionPage.Content>
          <CollectionLoading name='Projects' label='Loading Projects' />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <CollectionPage.Frame aria-label='Projects collection'>
        <CollectionPage.Toolbar aria-label='Projects actions' />
        <CollectionPage.Content>
          <CollectionError
            title='Projects'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  return <ProjectsList teamId={currentTeam.data.id} />;
}
