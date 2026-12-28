import { useState } from 'react';
import { TaskAgentWorkIndicator } from '@/features/agent/ui/TaskAgentWorkIndicator';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { Chat, Copy, MoreHorizontal } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { copyChatTitle } from '../copyChatTitle';
import { useWorkSpace, type ChatHistoryItem } from '../WorkSpaceContext';
import { CHAT_PAGE_SIZE, chatPage } from './chatPage';
import {
  SIDEBAR_CHILD_ROW_CLASS_NAME,
  SIDEBAR_LIST_CLASS_NAME,
  SIDEBAR_QUIET_TEXT_CLASS_NAME,
} from '@/shared/app-shell/sidebar/rowStyles';
import { SidebarNameField } from './SidebarNameField';
import { useSidebarQuery } from './SidebarQuery';

/** The open file's chats, newest first; the unsent one leads them while it is on screen or sending. */
export function SidebarChats() {
  const { sessions, draftChat, view, chatOpen, selectSession, renameSession } =
    useWorkSpace();
  const query = useSidebarQuery();
  const [limit, setLimit] = useState(CHAT_PAGE_SIZE);
  const activeId = chatOpen && view.kind === 'chat' ? view.sessionId : null;
  const draftActive = chatOpen && view.kind === 'new-chat';
  const listedDraft =
    draftActive || draftChat?.pendingSessionId ? draftChat : null;
  const { chats, hasMore } = chatPage(
    listedDraft
      ? [
          listedDraft,
          ...sessions.filter(({ id }) => id !== listedDraft.pendingSessionId),
        ]
      : sessions,
    query,
    limit,
    activeId,
  );
  return (
    <div
      role='group'
      aria-label='Chats'
      className={SIDEBAR_LIST_CLASS_NAME}
      {...REPLAY_PRIVATE}
    >
      {chats.map((chat) => (
        <ChatRow
          key={chat.id === null ? 'draft' : `session:${chat.id}`}
          chat={chat}
          active={chat.id === null ? draftActive : chat.id === activeId}
          onOpen={() => selectSession(chat.id)}
          onRename={(name) => {
            if (chat.id !== null) renameSession(chat.id, name);
          }}
        />
      ))}
      {hasMore ? (
        <button
          type='button'
          className={SIDEBAR_CHILD_ROW_CLASS_NAME}
          onClick={() => setLimit(limit + CHAT_PAGE_SIZE)}
        >
          Show more
        </button>
      ) : null}
      {chats.length === 0 ? (
        <p
          className={cn(
            'flex h-[30px] items-center pl-8',
            SIDEBAR_QUIET_TEXT_CLASS_NAME,
          )}
        >
          {query.trim() ? 'No matching chats' : 'No chats yet'}
        </p>
      ) : null}
    </div>
  );
}

/** Says the rows under a project are chats, before any of them is read. */
function ChatIcon() {
  return (
    <Chat
      aria-hidden='true'
      size={16}
      strokeWidth={1.5}
      className='pointer-events-none absolute top-[7px] left-8 text-[var(--editor-list-text)]'
    />
  );
}

function ChatRow({
  chat,
  active,
  onOpen,
  onRename,
}: {
  chat: ChatHistoryItem;
  active: boolean;
  onOpen: () => void;
  onRename: (name: string) => void;
}) {
  const document = useWorkspaceDoc();
  const [renaming, setRenaming] = useState(false);
  return (
    <div
      role='group'
      aria-label={chat.title}
      className='group/chat group/row relative shrink-0'
    >
      {renaming ? (
        <SidebarNameField
          label='Chat name'
          name={chat.title}
          onRename={onRename}
          onEditingComplete={() => setRenaming(false)}
          className={cn('pl-14', active && 'font-medium')}
        />
      ) : (
        <button
          type='button'
          aria-current={active ? 'page' : undefined}
          className={cn(
            SIDEBAR_CHILD_ROW_CLASS_NAME,
            'pl-14',
            // Clear of the options, which take the place of its status.
            'group-focus-within/chat:pr-7 group-hover/chat:pr-7 group-has-[[aria-expanded=true]]/chat:pr-7',
          )}
          // The second click of a double-click is the rename's; the chat is open already.
          onClick={(event) => {
            if (event.detail < 2) onOpen();
          }}
          // An unsent chat has nothing to name yet.
          onDoubleClick={chat.id === null ? undefined : () => setRenaming(true)}
        >
          <OverflowFadeText
            title={chat.title}
            tooltipPlacement='right'
            className='min-w-0 flex-1'
          >
            {chat.title}
          </OverflowFadeText>
          {chat.id === null ? null : (
            <span className='flex shrink-0 empty:hidden group-focus-within/chat:hidden group-hover/chat:hidden group-has-[[aria-expanded=true]]/chat:hidden'>
              <TaskAgentWorkIndicator
                document={document}
                sessionId={chat.id}
                running={chat.running}
                paused={chat.paused}
              />
            </span>
          )}
        </button>
      )}
      <ChatIcon />
      {renaming ? null : (
        <ContextMenu>
          <ContextMenu.ButtonTrigger
            label='Chat options'
            className='pointer-events-none absolute top-[5px] right-1.5 flex size-5 items-center justify-center rounded-[4px] text-app-label-muted opacity-0 hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground aria-expanded:pointer-events-auto aria-expanded:opacity-100 group-focus-within/chat:pointer-events-auto group-focus-within/chat:opacity-100 group-hover/chat:pointer-events-auto group-hover/chat:opacity-100'
          >
            <MoreHorizontal aria-hidden='true' size={16} strokeWidth={1.5} />
          </ContextMenu.ButtonTrigger>
          <ContextMenu.Content>
            <ContextMenu.Item
              icon={<Chat strokeWidth={1.5} />}
              onSelect={onOpen}
            >
              Open chat
            </ContextMenu.Item>
            <ContextMenu.Item
              icon={<Copy strokeWidth={1.5} />}
              onSelect={() => void copyChatTitle(chat.title)}
            >
              Copy title
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu>
      )}
    </div>
  );
}
