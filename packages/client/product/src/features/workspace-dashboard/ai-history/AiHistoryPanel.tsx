import { AiHistoryList } from './AiHistoryList';
import {
  PROJECT_CHAT_GROUPS,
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
        <AiHistoryList
          projectGroups={PROJECT_CHAT_GROUPS}
          standaloneChats={STANDALONE_CHAT_TITLES}
        />
      </div>
    </>
  );
}
