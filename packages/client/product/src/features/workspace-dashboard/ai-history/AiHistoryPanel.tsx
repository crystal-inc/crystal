import type { TeamId } from '@repo/workspace';
import { Panel } from '@/shared/panel';
import { AiHistoryList } from './AiHistoryList';
import { PROJECT_CHAT_GROUPS } from './historyFixtures';

export function AiHistoryPanel({ teamId }: { teamId: TeamId }) {
  return (
    <Panel.Body role='region' aria-label='AI history content'>
      <AiHistoryList teamId={teamId} projectGroups={PROJECT_CHAT_GROUPS} />
    </Panel.Body>
  );
}
