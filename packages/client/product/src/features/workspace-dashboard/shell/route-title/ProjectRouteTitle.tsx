import type { ProjectId } from '@repo/workspace';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { ResolvedProjectTitle } from './ResolvedProjectTitle';
import { RouteHeading } from './RouteHeading';

export function ProjectRouteTitle({ projectId }: { projectId: ProjectId }) {
  const currentTeam = useCurrentTeam();

  if (!currentTeam.data) {
    return <RouteHeading>Project</RouteHeading>;
  }

  return (
    <ResolvedProjectTitle projectId={projectId} teamId={currentTeam.data.id} />
  );
}
