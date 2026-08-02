import type { TeamId } from '@repo/workspace';
import { ProjectHistorySection } from './components/ProjectHistorySection';
import { StandaloneHistorySection } from './components/StandaloneHistorySection';
import type { AiHistoryProjectGroup } from './types';

interface AiHistoryListProps {
  teamId: TeamId;
  projectGroups: readonly AiHistoryProjectGroup[];
  standaloneChats: readonly string[];
}

export function AiHistoryList({
  teamId,
  projectGroups,
  standaloneChats,
}: AiHistoryListProps) {
  return (
    <nav aria-label='AI history navigation'>
      <ProjectHistorySection teamId={teamId} projectGroups={projectGroups} />
      <StandaloneHistorySection teamId={teamId} chats={standaloneChats} />
    </nav>
  );
}
