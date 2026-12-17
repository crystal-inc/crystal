import { useRef, useState } from 'react';
import {
  Compose,
  Copy,
  MessageCircle,
  MoreHorizontal,
} from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { notify } from '@repo/ui-kit/feedback/notify';
import { TaskAgentWorkIndicator } from '@/features/agent/ui/TaskAgentWorkIndicator';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkSpace, type ChatHistoryItem } from './WorkSpaceContext';
import { CHAT_HISTORY_PAGE_SIZE, groupChatHistory } from './groupChatHistory';
import { EditorListSearch } from '@/shared/app-shell/sidebar/EditorListSearch';
import './AgentsChatHistory.css';

async function copyChatTitle(title: string) {
  try {
    await navigator.clipboard.writeText(title);
    notify('Chat title copied');
  } catch {
    notify('Could not copy the chat title', { severity: 'error' });
  }
}

function ChatRow({
  session,
  active,
  onOpen,
}: {
  session: ChatHistoryItem;
  active: boolean;
  onOpen(): void;
}) {
  const document = useWorkspaceDoc();
  return (
    <div
      role='group'
      aria-label={session.title}
      className='agent-history-row relative'
    >
      <button
        type='button'
        aria-current={active ? 'page' : undefined}
        onClick={onOpen}
        className='agent-history-action w-full'
      >
        <span
          className='min-w-0 flex-1 truncate text-left'
          title={session.title}
        >
          {session.title}
        </span>
        {session.id !== null && (
          <TaskAgentWorkIndicator
            document={document}
            sessionId={session.id}
            running={session.running}
            paused={session.paused}
          />
        )}
      </button>
      <ContextMenu appearance='toolbar'>
        <ContextMenu.ButtonTrigger
          label='Chat options'
          className='agent-history-options absolute top-1 right-1 flex size-[22px] items-center justify-center rounded-[4px] hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-foreground'
        >
          <MoreHorizontal aria-hidden='true' size={16} />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item
            icon={<MessageCircle size={14} />}
            onSelect={onOpen}
          >
            Open chat
          </ContextMenu.Item>
          <ContextMenu.Item
            icon={<Copy size={14} />}
            onSelect={() => void copyChatTitle(session.title)}
          >
            Copy title
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}

export function AgentsChatHistory() {
  const {
    sessions,
    draftChat,
    view,
    chatOpen,
    newChat,
    selectSession,
    canCreateChat,
  } = useWorkSpace();
  const history = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(CHAT_HISTORY_PAGE_SIZE);
  const activeId = chatOpen && view.kind === 'chat' ? view.sessionId : null;
  const { groups, hasMore } = groupChatHistory(
    draftChat
      ? [
          draftChat,
          ...sessions.filter(
            (session) => session.id !== draftChat.pendingSessionId,
          ),
        ]
      : sessions,
    query,
    limit,
    activeId,
  );
  return (
    <>
      <div className='flex shrink-0'>
        <EditorListSearch
          label='Search chats'
          query={query}
          onQueryChange={(value) => {
            setQuery(value);
            setLimit(CHAT_HISTORY_PAGE_SIZE);
          }}
        />
      </div>
      <button
        type='button'
        disabled={!canCreateChat}
        data-tour-anchor='new-chat'
        onClick={() => {
          setQuery('');
          setLimit(CHAT_HISTORY_PAGE_SIZE);
          if (history.current) history.current.scrollTop = 0;
          newChat();
        }}
        className='agent-history-action disabled:pointer-events-none disabled:opacity-40'
      >
        <Compose aria-hidden='true' size={16} strokeWidth={1.5} />
        New chat
      </button>
      <div
        ref={history}
        key={query}
        className='agent-history-list min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]'
      >
        {groups.map((group) => (
          <section aria-label={group.label} key={group.label} className='pt-2'>
            <h3 className='agent-history-label font-medium'>{group.label}</h3>
            {group.sessions.map((session) => (
              <ChatRow
                key={session.id === null ? 'draft' : `session:${session.id}`}
                session={session}
                active={chatOpen && activeId === session.id}
                onOpen={() => selectSession(session.id)}
              />
            ))}
          </section>
        ))}
        {hasMore && (
          <button
            type='button'
            onClick={() => setLimit(limit + CHAT_HISTORY_PAGE_SIZE)}
            className='agent-history-action w-full'
          >
            Show more
          </button>
        )}
        {groups.length === 0 && (
          <p className='agent-history-label'>
            {query.trim() ? 'No matching chats' : 'No chats yet'}
          </p>
        )}
      </div>
    </>
  );
}
