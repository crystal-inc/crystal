import type { TeamId } from '@repo/workspace';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  useCurrentTeam,
  useProjects,
} from '@/features/workspace-catalog';
import { AiHistoryList } from './AiHistoryList';
import {
  PROJECT_CHAT_TITLES,
  STANDALONE_CHAT_TITLES,
} from './historyFixtures';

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
    return (
      <HistoryError onRetry={() => void currentTeam.refetch()} />
    );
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

  if (projects.isError) {
    return <HistoryError onRetry={() => void projects.refetch()} />;
  }

  const projectGroups = (projects.data ?? [])
    .filter(
      (project) => project.teamId === teamId && project.trashedAt === null,
    )
    .map((project, projectIndex) => {
      const chatStart = projectIndex % PROJECT_CHAT_TITLES.length;

      return {
        id: project.id,
        name: project.name,
        chats: PROJECT_CHAT_TITLES.slice(
          chatStart,
          Math.min(PROJECT_CHAT_TITLES.length, chatStart + 2),
        ),
      };
    });

  return (
    <AiHistoryList
      projectGroups={projectGroups}
      standaloneChats={STANDALONE_CHAT_TITLES}
    />
  );
}

function HistoryError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className='p-2'>
      <div
        role='alert'
        className='flex flex-col items-start gap-3 rounded-xl bg-app-surface p-4 text-title text-foreground'
      >
        <p>Couldn&apos;t load AI history.</p>
        <Button onClick={onRetry}>Try again</Button>
      </div>
    </div>
  );
}
