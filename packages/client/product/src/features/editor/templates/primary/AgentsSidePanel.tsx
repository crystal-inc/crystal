import type { RefObject } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { isApplePlatform } from '@/shared/utils/keyboard';
import type { PanelContextValue, PanelRevealMotion } from '@/shared/panel';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { AgentChatPanel } from './AgentChatPanel';
import { WorkSpaceColumn, WorkSpaceColumnHeader } from './WorkSpaceColumn';
import { useWorkSpace } from './WorkSpaceContext';

export const AGENTS_CHAT_MIN_WIDTH = 320;
/** 380px of chat, about 55 characters a line, beside the line dividing it from the canvas. */
export const AGENTS_CHAT_DEFAULT_WIDTH = 380 + 1;
export const AGENTS_CHAT_MAX_WIDTH = 900;

/** The open chat, left of the canvas in its container. */
export function AgentsChatColumn({
  chatPanel,
  editorRef,
  reveal,
}: {
  chatPanel: PanelContextValue;
  editorRef: RefObject<AiPromptEditorHandle | null>;
  reveal: PanelRevealMotion;
}) {
  const { chatOpen, view } = useWorkSpace();
  return (
    <>
      {/* Beside the column, which keeps what it held while it closes. */}
      {chatOpen && view.kind === 'chat' ? (
        <ChatOnScreen key={view.sessionId} sessionId={view.sessionId} />
      ) : null}
      <WorkSpaceColumn
        label='Chat'
        open={chatOpen}
        panel={chatPanel}
        reveal={reveal}
      >
        <AgentsChat editorRef={editorRef} />
      </WorkSpaceColumn>
    </>
  );
}

/** Mounted for as long as the chat is on screen: what happens there is no news. */
function ChatOnScreen({ sessionId }: { sessionId: string }) {
  const { chatNews } = useAgentSessionService();
  useMountEffect(() => chatNews.view(sessionId));
  return null;
}

function AgentsChat({
  editorRef,
}: {
  editorRef: RefObject<AiPromptEditorHandle | null>;
}) {
  const workSpace = useWorkSpace();
  const { view, openChats } = workSpace;
  const shownId = view.kind === 'chat' ? view.sessionId : null;
  return (
    <AgentChatPanel
      key={
        view.kind === 'chat' ? view.sessionId : `new-chat:${view.error ?? ''}`
      }
      header={
        <WorkSpaceColumnHeader
          title={openChats.find(({ id }) => id === shownId)?.title ?? 'Chat'}
          close={{
            label: 'Hide chat',
            shortcut: isApplePlatform ? '⌘E' : undefined,
            onClose: workSpace.toggleChat,
          }}
        />
      }
      editorRef={editorRef}
      documentId={workSpace.documentId}
      sessionId={shownId}
      draftModelId={view.kind === 'new-chat' ? view.modelId : null}
      {...(view.kind === 'new-chat' && view.draft !== undefined
        ? { initialDraft: view.draft }
        : {})}
      {...(view.kind === 'new-chat' && view.error !== undefined
        ? { initialError: view.error }
        : {})}
      onSessionCreated={workSpace.linkDraftSession}
      onOpenSession={workSpace.openSession}
      onNewChat={workSpace.newChat}
    />
  );
}
