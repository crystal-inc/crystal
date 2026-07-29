import type { TeamId } from '@repo/workspace';
import {
  useCurrentTeam,
  useProjects,
} from '@/features/workspace-catalog';
import { AiHistoryList } from './AiHistoryList';

export function AiHistoryPanel() {
  return (
    <>
      <div
        className='shrink-0 px-4 py-3'
        style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
      >
        <h2 className='text-section-label font-medium text-foreground'>
          AI history
        </h2>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <AiHistoryContent />
      </div>
    </>
  );
}

function AiHistoryContent() {
  const currentTeam = useCurrentTeam();

  if (currentTeam.isPending) {
    return (
      <p role='status' className='px-4 py-3 text-section-label text-foreground-muted'>
        Loading history…
      </p>
    );
  }

  if (currentTeam.isError || !currentTeam.data) {
    return <AiHistoryList projects={[]} />;
  }

  return <TeamAiHistory teamId={currentTeam.data.id} />;
}

function TeamAiHistory({ teamId }: { teamId: TeamId }) {
  const projects = useProjects(teamId);

  if (projects.isPending) {
    return (
      <p role='status' className='px-4 py-3 text-section-label text-foreground-muted'>
        Loading history…
      </p>
    );
  }

  return (
    <AiHistoryList
      projects={(projects.data ?? []).filter(
        (project) => project.teamId === teamId,
      )}
    />
  );
}
