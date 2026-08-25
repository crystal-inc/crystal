import type { TeamId } from '@repo/workspace';
import { Panel } from '@/shared/panel';
import { AiHistoryList } from './AiHistoryList';
import { useConversationHistoryGroups } from './useConversationHistoryGroups';

export function AiHistoryPanel({ teamId }: { teamId: TeamId }) {
  const groups = useConversationHistoryGroups(teamId);

  return (
    <Panel.Body role='region' aria-label='AI history content'>
      <AiHistoryList projectGroups={groups.data ?? []} />
    </Panel.Body>
  );
}
