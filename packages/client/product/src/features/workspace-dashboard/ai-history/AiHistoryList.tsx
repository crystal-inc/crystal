import { ProjectHistorySection } from './components/ProjectHistorySection';
import { StandaloneHistorySection } from './components/StandaloneHistorySection';
import type { AiHistoryProjectGroup } from './types';

interface AiHistoryListProps {
  projectGroups: readonly AiHistoryProjectGroup[];
  standaloneChats: readonly string[];
}

export function AiHistoryList({
  projectGroups,
  standaloneChats,
}: AiHistoryListProps) {
  return (
    <nav aria-label='AI history navigation'>
      <ProjectHistorySection projectGroups={projectGroups} />
      <StandaloneHistorySection chats={standaloneChats} />
    </nav>
  );
}
