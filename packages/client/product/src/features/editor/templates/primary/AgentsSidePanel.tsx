import type { CSSProperties, RefObject } from 'react';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { isApplePlatform } from '@/shared/utils/keyboard';
import {
  Comment,
  Compose,
  PanelRightClose,
  PanelRightOpen,
  X,
} from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  CONTROL_HEIGHT,
  CONTROL_ROW_INSET,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell';
import {
  Panel,
  PanelReveal,
  type PanelContextValue,
  type PanelRevealMotion,
} from '@/shared/panel';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import {
  SIDEBAR_WIDTH,
  SidebarGroup,
  SidebarNavRow,
} from '@/shared/app-shell/sidebar/SidebarNav';
import { TaskAgentWorkIndicator } from '@/features/agent/ui/TaskAgentWorkIndicator';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { AgentChatPanel } from './AgentChatPanel';
import { useWorkSpace } from './WorkSpaceContext';
import { AGENTS_CHAT_ATTRIBUTE } from './useChatComposerShortcut';

export const AGENTS_LIST_WIDTH = SIDEBAR_WIDTH;

/** Both headers sit on the canvas controls' line: the pane inset, then the row's own inset. */
const HEADER_TOP = WORK_SURFACE_PANE_INSET + CONTROL_ROW_INSET;
/** The New chat row (32px) is centred on the chat header's controls (30px). */
const LIST_TOP = HEADER_TOP - (32 - CONTROL_HEIGHT) / 2;
const AGENTS_LIST_ID = 'editor-agent-chats';
const HEADER_SIDE_INSET = 8;
const HEADER_CONTROL_GAP = 12;
const HISTORY_CONTROL_SPACE = CONTROL_HEIGHT + HEADER_CONTROL_GAP;

/**
 * The chat column is white, so its greys come from the shell rather than the
 * near-white the composer uses on the canvas: the prompt's tray and the
 * reader's own messages take the sidebar's grey. The field stays white and is
 * lifted off the column by the raised shadow, so it does not melt into it.
 */
const CHAT_COLUMN_STYLE = {
  background: PANE_TRAY_FILL,
  '--app-prompt-tray-bg': 'var(--app-shell-bg)',
  '--app-prompt-card-shadow': 'var(--app-raised-shadow)',
} as CSSProperties;

const HEADER_BUTTON_CLASS =
  'flex size-[30px] shrink-0 items-center justify-center rounded-[9px] text-app-label-muted transition-colors hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** The work row owns this control so hiding its list never moves the button. */
export function AgentsListToggle({
  agentsTrigger,
}: {
  agentsTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const { agentsOpen, listOpen, chatOpen, toggleList } = useWorkSpace();
  if (!agentsOpen) return null;
  const Icon = listOpen ? PanelRightClose : PanelRightOpen;
  const label = listOpen ? 'Hide chats' : 'Show chats';
  return (
    <div
      className='pointer-events-auto absolute'
      style={{
        top: HEADER_TOP,
        right: WORK_SURFACE_GUTTER + HEADER_SIDE_INSET,
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
      }}
    >
      <Tooltip label={label}>
        <button
          type='button'
          aria-expanded={listOpen}
          aria-controls={AGENTS_LIST_ID}
          className={HEADER_BUTTON_CLASS}
          onClick={() => {
            toggleList();
            if (!chatOpen) agentsTrigger.current?.focus();
          }}
        >
          <Icon aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * The Agents panel, opened from the titlebar's Agents button, is two independent parts:
 *
 * - the open chat, a column INSIDE the canvas's own container (`AgentsChatColumn`, handed to
 *   the work surface frame as its trailing column), so the frame's contour, corners and shadow
 *   wrap the canvases and the chat as one surface;
 * - the chat list (`AgentsList`), outside that container on the window's own background, along
 *   its right edge as the dashboard's sidebar runs along its left — the same rows, no surface
 *   of its own.
 *
 * The Agents button opens the list alone; picking a chat brings the column in; either can then
 * be put away while the other stays.
 */
export function AgentsList({ reveal }: { reveal: PanelRevealMotion }) {
  const { listOpen } = useWorkSpace();
  return (
    <PanelReveal
      as='nav'
      id={AGENTS_LIST_ID}
      aria-label='Chats'
      open={listOpen}
      size={AGENTS_LIST_WIDTH}
      reveal={reveal}
      {...REPLAY_PRIVATE}
      className='pointer-events-auto'
    >
      <AgentsListContent />
    </PanelReveal>
  );
}

function AgentsListContent() {
  const document = useWorkspaceDoc();
  const { sessions, view, chatOpen, newChat, selectSession, canCreateChat } =
    useWorkSpace();
  const ordered = sessions.toSorted(
    (a, b) => Number(b.running) - Number(a.running),
  );
  return (
    <div
      className='dashboard-surface pointer-events-auto flex min-h-0 flex-1 flex-col gap-1 bg-app-shell pr-3 pb-3 pl-1.5'
      style={{
        width: AGENTS_LIST_WIDTH,
        paddingTop: LIST_TOP,
      }}
    >
      {/* The dashboard sidebar's grammar: the action that adds to the list
          first, as a row with its shortcut, then the list under a quiet
          caption. */}
      {/* The one action here: the list's own row, set apart only by its
          primary ink and its glyph. */}
      <div
        className='shrink-0'
        style={{ paddingRight: CONTROL_HEIGHT + HEADER_CONTROL_GAP }}
      >
        <button
          type='button'
          disabled={!canCreateChat}
          onClick={() => newChat()}
          className='flex h-8 w-full shrink-0 items-center gap-2 rounded-[8px] px-2 text-left text-[13px] leading-5 text-[var(--dashboard-text)] transition-colors hover:bg-[var(--dashboard-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:pointer-events-none disabled:opacity-40'
        >
          <Compose aria-hidden='true' size={16} strokeWidth={1.5} />
          <span className='min-w-0 flex-1 truncate'>New chat</span>
        </button>
      </div>
      <SidebarGroup
        label='Chats'
        className='min-h-0 flex-1 overflow-y-auto pt-1'
      >
        {ordered.length > 0 ? (
          ordered.map((session) => (
            <SidebarNavRow
              key={session.id}
              icon={<Comment aria-hidden='true' size={16} strokeWidth={1.5} />}
              label={
                <OverflowFadeText title={session.title}>
                  {session.title}
                </OverflowFadeText>
              }
              active={
                chatOpen &&
                view.kind === 'chat' &&
                view.sessionId === session.id
              }
              trailing={
                <TaskAgentWorkIndicator
                  document={document}
                  sessionId={session.id}
                  running={session.running}
                />
              }
              onClick={() => selectSession(session.id)}
            />
          ))
        ) : (
          <p className='px-2 py-1.5 text-[13px] leading-5 text-[var(--dashboard-text-tertiary)]'>
            No chats yet
          </p>
        )}
      </SidebarGroup>
    </div>
  );
}

/** The open chat, as the work surface frame's trailing column. */
export function AgentsChatColumn({
  chatPanel,
  editorRef,
  onOpenCodeMode,
  onOpenDesignMode,
  reveal,
}: {
  onOpenCodeMode(): void;
  onOpenDesignMode(): void;
  chatPanel: PanelContextValue;
  editorRef: RefObject<AiPromptEditorHandle | null>;
  reveal: PanelRevealMotion;
}) {
  const { chatOpen } = useWorkSpace();
  return (
    <Panel.Provider {...chatPanel}>
      <PanelReveal
        aria-label='Chat'
        open={chatOpen}
        size={chatPanel.state.size}
        reveal={reveal}
        handle={<Panel.ResizeHandle />}
      >
        <AgentsChat
          editorRef={editorRef}
          onOpenCodeMode={onOpenCodeMode}
          onOpenDesignMode={onOpenDesignMode}
        />
      </PanelReveal>
    </Panel.Provider>
  );
}

function AgentsChat({
  editorRef,
  onOpenCodeMode,
  onOpenDesignMode,
}: {
  onOpenCodeMode(): void;
  onOpenDesignMode(): void;
  editorRef: RefObject<AiPromptEditorHandle | null>;
}) {
  const workSpace = useWorkSpace();
  const { view, listOpen } = workSpace;
  const title =
    view.kind === 'chat'
      ? (workSpace.sessions.find((session) => session.id === view.sessionId)
          ?.title ?? 'Chat')
      : 'New chat';
  return (
    <section
      {...{ [AGENTS_CHAT_ATTRIBUTE]: '' }}
      className='relative flex min-h-0 min-w-0 flex-1 flex-col'
      style={CHAT_COLUMN_STYLE}
    >
      {/* Closing belongs to the chat; history stays at the work row's right edge. */}
      <header
        className='flex shrink-0 items-center gap-2.5 px-2'
        style={{
          // The same inset below the controls as above them.
          paddingBlock: HEADER_TOP,
          paddingRight: listOpen
            ? HEADER_SIDE_INSET
            : HEADER_SIDE_INSET + HISTORY_CONTROL_SPACE,
          height: HEADER_TOP * 2 + CONTROL_HEIGHT,
        }}
      >
        <Tooltip
          label='Hide chat'
          shortcut={isApplePlatform ? '⌘E' : undefined}
        >
          <button
            type='button'
            className={HEADER_BUTTON_CLASS}
            onClick={workSpace.toggleChat}
          >
            <X aria-hidden='true' size={16} strokeWidth={1.5} />
          </button>
        </Tooltip>
        {/* -translate-y-px is optical: the lowercase that fills the line sits a
            pixel below the icons' centre without it. */}
        <h2 className='min-w-0 max-w-[280px] -translate-y-px text-label font-[420] text-app-label-muted'>
          <OverflowFadeText title={title}>{title}</OverflowFadeText>
        </h2>
      </header>
      <AgentChatPanel
        key={
          view.kind === 'chat' ? view.sessionId : `new-chat:${view.error ?? ''}`
        }
        editorRef={editorRef}
        documentId={workSpace.documentId}
        sessionId={view.kind === 'chat' ? view.sessionId : null}
        draftModelId={view.kind === 'new-chat' ? view.modelId : null}
        {...(view.kind === 'new-chat' && view.draft !== undefined
          ? { initialDraft: view.draft }
          : {})}
        {...(view.kind === 'new-chat' && view.error !== undefined
          ? { initialError: view.error }
          : {})}
        onOpenSession={workSpace.openSession}
        onNewChat={workSpace.newChat}
        onOpenCodeMode={onOpenCodeMode}
        onOpenDesignMode={onOpenDesignMode}
      />
    </section>
  );
}
