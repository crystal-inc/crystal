import type { TeamId } from '@repo/workspace';
import { ProjectHistorySection } from './components/ProjectHistorySection';
import type { AiHistoryProjectGroup } from './types';

interface AiHistoryListProps {
  teamId: TeamId;
  projectGroups: readonly AiHistoryProjectGroup[];
}

export function AiHistoryList({ teamId, projectGroups }: AiHistoryListProps) {
  return (
    <nav aria-label='AI history navigation'>
      <ProjectHistorySection teamId={teamId} projectGroups={projectGroups} />
    </nav>
  );
}
