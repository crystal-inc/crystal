import type { ProjectId } from '@repo/workspace';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { CollectionError } from '../workspace-collection/CollectionError';
import { CollectionLoading } from '../workspace-collection/CollectionLoading';
import { CollectionPage } from '../workspace-collection/collection-page';
import { CurrentTeamProject } from './project-detail/CurrentTeamProject';
import { ProjectStatusFrame } from './project-detail/ProjectStatusFrame';

export function ProjectPage({ projectId }: { projectId: ProjectId }) {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Project' />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Project'
            onRetry={() => void currentTeam.refetch()}
          />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  return (
    <CurrentTeamProject projectId={projectId} teamId={currentTeam.data.id} />
  );
}
