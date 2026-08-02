import type { TeamId } from '@repo/workspace';
import { Panel } from '@/shared/panel';
import { AiHistoryList } from './AiHistoryList';
import {
  PROJECT_CHAT_GROUPS,
  STANDALONE_CHAT_TITLES,
} from './historyFixtures';

export function AiHistoryPanel({ teamId }: { teamId: TeamId }) {
  return (
    <Panel.Body role='region' aria-label='AI history content'>
      <AiHistoryList
        teamId={teamId}
        projectGroups={PROJECT_CHAT_GROUPS}
        standaloneChats={STANDALONE_CHAT_TITLES}
      />
    </Panel.Body>
  );
}
