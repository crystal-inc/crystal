import { useRef, type RefObject } from 'react';
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from 'framer-motion';
import {
  HOVER_INTENT_MS,
  useHoverIntent,
  useMountEffect,
} from '@repo/shared/react';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { PanelRightClose, PanelRightOpen, X } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Tooltip } from '@repo/ui-kit/overlays';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  CONTROL_HEIGHT,
  CONTROL_ROW_INSET,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import {
  PANEL_REVEAL_TRANSITION,
  Panel,
  PanelReveal,
  type PanelContextValue,
  type PanelRevealMotion,
} from '@/shared/panel';
import { SIDEBAR_WIDTH } from '@/shared/app-shell/sidebar/SidebarNav';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { AgentChatPanel } from './AgentChatPanel';
import { AgentsChatHistory } from './AgentsChatHistory';
import { useWorkSpace } from './WorkSpaceContext';

export const AGENTS_LIST_WIDTH = SIDEBAR_WIDTH;
export const AGENTS_CHAT_MIN_WIDTH = 320;
// The resize track includes the gutter to the right of the 480px card.
export const AGENTS_CHAT_DEFAULT_WIDTH = 480 + WORK_SURFACE_PANE_INSET;
export const AGENTS_CHAT_MAX_WIDTH = 900;

/** From the work surface edge to a header button, on both axes. */
const HEADER_INSET = WORK_SURFACE_PANE_INSET + CONTROL_ROW_INSET;
// Search starts one list gap below the stationary history toggle.
const LIST_TOP = HEADER_INSET + CONTROL_HEIGHT + 4;
const AGENTS_LIST_ID = 'editor-agent-chats';
const AGENTS_LIST_PREVIEW_ID = 'editor-agent-chats-preview';
const HEADER_CONTROL_GAP = 12;
const HISTORY_CONTROL_SPACE = CONTROL_HEIGHT + HEADER_CONTROL_GAP;

/** The chat list's surface, pinned beside the chat or previewed over it. */
const LIST_SURFACE_CLASS =
  'agent-history dashboard-surface pointer-events-auto flex min-h-0 flex-1 flex-col gap-1';
/** The preview rests on the chat pane's own edges, from the work row's. */
const PREVIEW_INSET = WORK_SURFACE_PANE_INSET;
/** How far the preview slides on its way in and out. */
const PREVIEW_SLIDE = 12;

const HEADER_BUTTON_CLASS =
  'flex size-[30px] shrink-0 items-center justify-center rounded-[9px] text-app-label-muted transition-colors hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** The work row owns this control so hiding its list never moves the button. */
function AgentsListToggle({
  agentsTrigger,
}: {
  agentsTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const { listOpen, listPreview, chatOpen, toggleList, previewList } =
    useWorkSpace();
  const pointerInside = useRef(false);
  // The list peeks only once the pointer settles here, not as it passes by.
  const intent = useHoverIntent(previewList, HOVER_INTENT_MS);
  const Icon = listOpen ? PanelRightClose : PanelRightOpen;
  const label = listOpen ? 'Hide chats' : 'Show chats';
  return (
    <div
      className='pointer-events-auto absolute'
      style={{
        top: HEADER_INSET,
        right: WORK_SURFACE_GUTTER + HEADER_INSET,
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
      }}
    >
      <Tooltip label={label}>
        <button
          type='button'
          aria-expanded={listOpen || listPreview}
          aria-controls={listPreview ? AGENTS_LIST_PREVIEW_ID : AGENTS_LIST_ID}
          className={`${HEADER_BUTTON_CLASS} aria-expanded:rounded-[6px]`}
          onPointerEnter={(event) => {
            // Replacing the icon on click can send another enter without a leave.
            if (event.pointerType === 'touch' || pointerInside.current) return;
            pointerInside.current = true;
            if (event.buttons === 0) intent.onPointerEnter();
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') pointerInside.current = false;
            intent.onPointerLeave();
          }}
          onClick={() => {
            intent.onPointerLeave();
            toggleList();
            if (!chatOpen) agentsTrigger.current?.focus();
          }}
        >
          <Icon
            aria-hidden='true'
            className='pointer-events-none'
            size={16}
            strokeWidth={1.5}
          />
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * The hovered list, Arc's peek: a floating card over the chat's trailing edge, sharing
 * the chat pane's corner, so peeking at the chats moves neither the canvas, the chat nor
 * the toggle, which stays on top in the card's first row. It slides in a short way from
 * where it rests and out again when the pointer leaves; Escape puts it away.
 */
function AgentsListPreview({
  documentId,
  onDismiss,
}: {
  documentId: string;
  onDismiss(): void;
}) {
  const nav = useRef<HTMLElement>(null);
  // Leaving, it is only an image of the list.
  const leaving = !useIsPresent();
  const reduceMotion = useReducedMotion();
  useMountEffect(() => {
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || nav.current?.inert) return;
      // The preview is the topmost layer: this Escape is its, not the composer's.
      event.stopPropagation();
      onDismiss();
    };
    document.addEventListener('keydown', dismissOnEscape, true);
    return () => document.removeEventListener('keydown', dismissOnEscape, true);
  });
  return (
    <motion.nav
      ref={nav}
      id={AGENTS_LIST_PREVIEW_ID}
      aria-label='Chats'
      aria-hidden={leaving || undefined}
      inert={leaving}
      {...REPLAY_PRIVATE}
      className='pointer-events-auto absolute flex flex-col'
      style={{
        top: PREVIEW_INSET,
        right: WORK_SURFACE_GUTTER + PREVIEW_INSET,
        bottom: WORK_SURFACE_GUTTER + PREVIEW_INSET,
        width: AGENTS_LIST_WIDTH,
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
      }}
      initial={{ x: PREVIEW_SLIDE, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: PREVIEW_SLIDE, opacity: 0 }}
      transition={{
        ...PANEL_REVEAL_TRANSITION,
        duration: reduceMotion ? 0 : PANEL_REVEAL_TRANSITION.duration,
      }}
    >
      <FloatingContainer
        radius={WORK_SURFACE_CORNER_RADIUS}
        className='flex min-h-0 flex-1 flex-col'
        // Raised off the chat as its prompt card is.
        style={{ boxShadow: 'var(--app-raised-shadow)' }}
      >
        <div
          className={`${LIST_SURFACE_CLASS} agent-history-floating p-1.5`}
          style={{ paddingTop: LIST_TOP - PREVIEW_INSET }}
        >
          <AgentsChatHistory key={documentId} />
        </div>
      </FloatingContainer>
    </motion.nav>
  );
}

/**
 * The Agents panel, opened from the titlebar's Agents button, is two independent parts:
 *
 * - the open chat, a column INSIDE the canvas's own container (`AgentsChatColumn`, handed to
 *   the work surface frame as its trailing column), so the frame's contour, corners and shadow
 *   wrap the canvases and the chat as one surface;
 * - the chat list (`AgentsList`), outside that container on the window's own background.
 *
 * A pinned list takes its own width beside the chat. A hovered one (`AgentsListPreview`)
 * floats over the chat instead, so nothing moves; it shares one pointer boundary with the
 * toggle.
 */
export function AgentsList({
  reveal,
  agentsTrigger,
}: {
  reveal: PanelRevealMotion;
  agentsTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const { documentId, agentsOpen, listOpen, listPreview, dismissListPreview } =
    useWorkSpace();
  return (
    <div className='contents' onPointerLeave={dismissListPreview}>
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
        <div
          className={`${LIST_SURFACE_CLASS} bg-app-shell pr-3 pb-3 pl-1.5`}
          style={{ paddingTop: LIST_TOP }}
        >
          <AgentsChatHistory key={documentId} />
        </div>
      </PanelReveal>
      <AnimatePresence initial={false}>
        {listPreview && (
          <AgentsListPreview
            key='preview'
            documentId={documentId}
            onDismiss={dismissListPreview}
          />
        )}
      </AnimatePresence>
      {agentsOpen && <AgentsListToggle agentsTrigger={agentsTrigger} />}
    </div>
  );
}

/** The open chat, as the work surface frame's trailing column. */
export function AgentsChatColumn({
  chatPanel,
  editorRef,
  reveal,
}: {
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
        leftShadowSpace={WORK_SURFACE_PANE_INSET}
        style={{ background: PANE_TRAY_FILL }}
        size={chatPanel.state.size}
        reveal={reveal}
        handle={<Panel.ResizeHandle />}
      >
        <AgentsChat editorRef={editorRef} />
      </PanelReveal>
    </Panel.Provider>
  );
}

function AgentsChat({
  editorRef,
}: {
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
    <AgentChatPanel
      key={
        view.kind === 'chat' ? view.sessionId : `new-chat:${view.error ?? ''}`
      }
      header={
        <header
          className='flex shrink-0 items-center gap-2.5'
          style={{
            paddingBlock: CONTROL_ROW_INSET,
            paddingLeft: CONTROL_ROW_INSET,
            // The toggle sits over this header unless the list is pinned beside the chat.
            paddingRight: listOpen
              ? CONTROL_ROW_INSET
              : CONTROL_ROW_INSET + HISTORY_CONTROL_SPACE,
            height: CONTROL_ROW_INSET * 2 + CONTROL_HEIGHT,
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
          <h2 className='min-w-0 text-label font-[420] text-[#6b6b6b] dark:text-app-label-muted'>
            <OverflowFadeText title={title}>{title}</OverflowFadeText>
          </h2>
        </header>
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
      onSessionCreated={workSpace.linkDraftSession}
      onOpenSession={workSpace.openSession}
      onNewChat={workSpace.newChat}
    />
  );
}
