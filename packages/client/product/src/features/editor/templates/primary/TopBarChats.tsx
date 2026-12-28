import { useState } from 'react';
import { motion, useTransform } from 'framer-motion';
import {
  useAgentCanvasRuns,
  hasSessionRun,
} from '@/features/agent/hooks/useAgentCanvasRuns';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { PanelRevealMotion } from '@/shared/panel';
import { Chat } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { copyChatTitle } from './copyChatTitle';
import { PageTab } from '@/shared/app-shell/tabs/PageTab';
import { TabStrip } from '@/shared/app-shell/tabs/TabStrip';
import { TAB_SLOT_CLASS_NAME } from '@/shared/app-shell/tabs/styles';
import { useWorkSpace } from './WorkSpaceContext';

/**
 * Room for the icon, a tab and the plus. The narrowest chat beside a hidden
 * sidebar still leaves this much, so the pages always start over the canvas.
 */
const MIN_WIDTH = 150;

/** The chats the reader has opened, as tabs over the chat's column; gone while it is closed. */
export function TopBarChats({ reveal }: { reveal: PanelRevealMotion }) {
  const { chatOpen } = useWorkSpace();
  const minWidth = useTransform(() => reveal.progress.get() * MIN_WIDTH);
  return (
    <motion.div
      className='relative h-full flex-1'
      data-editor-chrome-enter='top'
      style={{ minWidth }}
    >
      {/* Clipped as the column opens, with room at the start for the first
          tab's edge and at the end before the pages. */}
      <div className='absolute inset-y-0 right-0 -left-1 overflow-hidden pr-3 pl-1'>
        {chatOpen ? <ChatTabs /> : null}
      </div>
    </motion.div>
  );
}

function ChatTabs() {
  const {
    view,
    openChats,
    canCreateChat,
    newChat,
    selectSession,
    renameSession,
    closeChat,
  } = useWorkSpace();
  const [editing, setEditing] = useState<string | null>(null);
  const activeId = view.kind === 'chat' ? view.sessionId : null;
  const runs = useAgentCanvasRuns(useWorkspaceDoc());
  return (
    <TabStrip
      label='Open chats'
      icon={Chat}
      add={{
        label: 'New chat',
        disabled: !canCreateChat,
        onClick: () => newChat(),
      }}
    >
      {openChats.map(({ id, title, running }) => {
        const tabId = id === null ? 'chat-draft' : `chat:${id}`;
        const working = running || (id !== null && hasSessionRun(runs, id));
        return (
          <ContextMenu key={tabId}>
            <ContextMenu.Trigger className={`${TAB_SLOT_CLASS_NAME} h-full`}>
              <PageTab
                id={tabId}
                name={title}
                active={id === activeId}
                workIndicator={
                  working ? (
                    <AgentWorkIndicator className='agent-page-loader' />
                  ) : null
                }
                onClose={() => closeChat(id)}
                onActivate={() => selectSession(id)}
                {...(id === null
                  ? {}
                  : {
                      editing: editing === id,
                      renameLabel: 'Chat name',
                      onStartRename: () => setEditing(id),
                      onRename: (name: string) => renameSession(id, name),
                      onEditComplete: () => setEditing(null),
                    })}
              />
            </ContextMenu.Trigger>
            <ContextMenu.Content>
              <ContextMenu.Item onSelect={() => closeChat(id)}>
                Close
              </ContextMenu.Item>
              {id === null ? null : (
                <ContextMenu.Item onSelect={() => void copyChatTitle(title)}>
                  Copy title
                </ContextMenu.Item>
              )}
            </ContextMenu.Content>
          </ContextMenu>
        );
      })}
    </TabStrip>
  );
}
