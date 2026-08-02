import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { ProjectsFrame } from './components/ProjectsFrame';
import { ProjectsList } from './components/ProjectsList';

export function ProjectsPage() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <ProjectsFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Projects' label='Loading Projects' />
        </CollectionPage.Content>
      </ProjectsFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <ProjectsFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Projects'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </ProjectsFrame>
    );
  }

  return <ProjectsList teamId={currentTeam.data.id} />;
}
