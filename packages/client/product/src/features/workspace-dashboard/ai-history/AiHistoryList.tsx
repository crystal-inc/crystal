import { ProjectHistorySection } from './components/ProjectHistorySection';
import type { AiHistoryProjectGroup } from './types';

interface AiHistoryListProps {
  projectGroups: readonly AiHistoryProjectGroup[];
}

export function AiHistoryList({ projectGroups }: AiHistoryListProps) {
  return (
    <nav aria-label='AI history navigation'>
      <ProjectHistorySection projectGroups={projectGroups} />
    </nav>
  );
}
