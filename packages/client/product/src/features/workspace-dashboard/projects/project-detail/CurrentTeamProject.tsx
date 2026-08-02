import type { ProjectId, TeamId } from '@repo/workspace';
import { useProjects } from '@/features/workspace-catalog';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { CollectionPage } from '../../workspace-collection/collection-page';
import { ProjectNotFound } from './ProjectNotFound';
import { ProjectStatusFrame } from './ProjectStatusFrame';
import { ProjectWorkspaces } from './ProjectWorkspaces';

export function CurrentTeamProject({
  projectId,
  teamId,
}: {
  projectId: ProjectId;
  teamId: TeamId;
}) {
  const projects = useProjects(teamId);

  if (projects.isPending) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionLoading name='Project' />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  if (projects.isError) {
    return (
      <ProjectStatusFrame>
        <CollectionPage.Content>
          <CollectionError
            title='Project'
            onRetry={() => void projects.refetch()}
          />
        </CollectionPage.Content>
      </ProjectStatusFrame>
    );
  }

  const project = projects.data.find(
    (candidate) =>
      candidate.id === projectId &&
      candidate.teamId === teamId &&
      candidate.trashedAt === null,
  );
  if (!project) return <ProjectNotFound />;

  return <ProjectWorkspaces project={project} teamId={teamId} />;
}
