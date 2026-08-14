import type { ProjectId, TeamId } from '@repo/workspace';
import { useProjects } from '@/features/workspace-catalog';
import { CollectionError } from '../../workspace-collection/CollectionError';
import { CollectionLoading } from '../../workspace-collection/CollectionLoading';
import { CollectionPage } from '../../workspace-collection/collection-page';
import { ProjectNotFound } from './ProjectNotFound';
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
      <CollectionPage.Frame aria-label='Project workspace collection'>
        <CollectionPage.Toolbar aria-label='Project actions' />
        <CollectionPage.Content>
          <CollectionLoading name='Project' />
        </CollectionPage.Content>
      </CollectionPage.Frame>
    );
  }

  if (projects.isError) {
    return (
      <CollectionPage.Frame aria-label='Project workspace collection'>
        <CollectionPage.Toolbar aria-label='Project actions' />
        <CollectionPage.Content>
          <CollectionError
            title='Project'
            onRetry={() => void projects.refetch()}
          />
        </CollectionPage.Content>
      </CollectionPage.Frame>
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
