import { Panel } from '@/shared/panel';
import { AiHistoryList } from './AiHistoryList';
import {
  PROJECT_CHAT_GROUPS,
  STANDALONE_CHAT_TITLES,
} from './historyFixtures';

export function AiHistoryPanel() {
  return (
    <Panel.Content>
      <Panel.Header title='AI history' role='heading' aria-level={2} />
      <Panel.Body role='region' aria-label='AI history content'>
        <AiHistoryList
          projectGroups={PROJECT_CHAT_GROUPS}
          standaloneChats={STANDALONE_CHAT_TITLES}
        />
      </Panel.Body>
    </Panel.Content>
  );
}
