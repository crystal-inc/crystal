import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { observeFeature } from '@/features/product-analytics/core/observe';
import { useAgentEditorContext } from '@/features/agent/hooks/useAgentEditorContext';
import {
  createContext,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  AGENT_SESSION_UNTITLED,
  agentFailureMessage,
  GENERIC_DELIVERY_FAILURE,
} from '@/features/ai-agent/domain/aiNotices';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import {
  captureAgentChatLaunch,
  startAgentChat,
} from '@/features/agent/application/startAgentChat';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { WorkspaceEditDeniedError } from '@/features/editor/core/workspace/workspaceEditAuthority';
import type { AgentChatStatusReader } from '@/features/agent/application/agentNews';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import type { AgentFileStatus } from '@/features/agent/domain/agentFileStatus';
import { useAgentQueryCache } from '@/features/agent/queries/useAgentQueryCache';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { agentMessageText } from '@/features/agent/domain/agentDraft';
import { agentSessionDisplayTitle } from '@/features/agent/domain/agentSessionTitle';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { notify } from '@repo/ui-kit/feedback/notify';

import {
  createWorkSpacePresentation,
  restoreChatOpen,
  restoreWorkSpaceView,
  withChatOpen,
  sentDraftChat,
  type WorkSpacePresentation,
  type WorkSpaceView,
} from '@/features/editor/core/workspace/workSpacePresentation';
export type { WorkSpaceView } from '@/features/editor/core/workspace/workSpacePresentation';

export interface WorkSpaceSessionItem {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly running: boolean;
  /** What its row says of it; a running one says nothing once its question was seen. */
  readonly status: AgentFileStatus | null;
}

/**
 * The document's single unsent composer: it has no server session until its first message is
 * sent. Its tab stays until it is closed; the sidebar lists it only while it is shown.
 */
interface DraftChat {
  readonly id: null;
  readonly pendingSessionId?: string;
  readonly modelId: string | null;
  readonly title: string;
  readonly createdAt: string;
  readonly running: false;
}

export type ChatHistoryItem = WorkSpaceSessionItem | DraftChat;

/** A chat with a tab; `null` is the unsent one. */
interface OpenChat {
  readonly id: string | null;
  readonly title: string;
  readonly running: boolean;
}

/** What the open file's own panel shows, docked right of the canvas. */
type FilePanelView = 'tokens' | 'components';

export interface WorkSpaceValue {
  /** The open file's panel, whichever view it shows. */
  readonly filePanelOpen: boolean;
  /** The Tokens panel. */
  readonly tokensOpen: boolean;
  /** The Components panel, in the Tokens panel's place. */
  readonly componentsOpen: boolean;
  readonly filePanelView: FilePanelView;
  /** The chat, docked left of the canvas. */
  readonly chatOpen: boolean;
  readonly view: WorkSpaceView;
  readonly documentId: string;
  /** This document's agent sessions (server state), newest first as the server lists them. */
  readonly sessions: readonly WorkSpaceSessionItem[];
  readonly draftChat: DraftChat | null;
  /** The chats the reader has open, in the order they were opened. */
  readonly openChats: readonly OpenChat[];
  readonly canCreateChat: boolean;
  toggleChat(): void;
  newChat(modelId?: string | null): void;
  selectSession(sessionId: string | null): void;
  /** Name a chat; until then it is called by its first message. */
  renameSession(sessionId: string, name: string): void;
  /** Close a chat's tab, keeping the chat; the one beside it takes its place on screen. */
  closeChat(id: string | null): void;
  linkDraftSession(sessionId: string): void;
  /** Publish a newly created session only while the captured chat view is still open. */
  openSession(sessionId: string): void;
  /** Open the chat column on `sessionId`, listed yet or not (a task just started elsewhere). */
  showSession(sessionId: string): void;
  /**
   * The canvas prompt's hand-off: a new session with this first message. `content` is composer
   * draft text and may reference `options.attachments` (`[[attachment:<id>]]`); attachments this
   * document's agent cannot take are not sent, and the user is told so.
   */
  startChat(
    content: string,
    modelId?: string,
    onSettled?: (sessionId: string | null) => void,
    options?: StartChatOptions,
  ): boolean;
  /** Toggle the Tokens panel. */
  showTokens(): void;
  /** Toggle the Components panel. */
  showComponents(): void;
  reset(): void;
}

export interface StartChatOptions {
  readonly attachments?: readonly AiAttachmentRef[];
}

/** Shown when a chat starts without the files picked for it (the on-device agent takes none). */
export const ATTACHMENTS_NOT_SENT_NOTICE =
  'Your files were not sent: AI for this file cannot take attachments.';
/** The composer's own warning, repeated for a chat started outside it. */
export const IMAGES_NOT_VISIBLE_NOTICE =
  'This model cannot view images; it can only see their attachment names.';

interface WorkSpacePanelControls {
  /** The Tokens panel's open state and toggle. */
  readonly open: boolean;
  toggle(): void;
  readonly documentId: string;
  readonly initialSessionId?: string;
}

const ACTIVE_STATUSES = new Set(['queued', 'running']);

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

const DRAFT_TITLE = 'New chat';
/** Until the session list names it. */
const SHOWN_CHAT_TITLE = 'Chat';

const NO_CHAT_NAMES: Readonly<Record<string, string>> = {};
const noChatNames = () => NO_CHAT_NAMES;
const NO_CHAT_STATUS: AgentChatStatusReader = () => null;
const noChatStatus = () => NO_CHAT_STATUS;
const subscribeToNothing = () => () => {};

const NEW_CHAT: WorkSpaceView = { kind: 'new-chat', modelId: null };

/** A document's presentation as this device last left it. */
function restoredPresentation(
  documentKey: string,
  available: boolean,
): WorkSpacePresentation {
  return {
    documentKey,
    chatOpen: restoreChatOpen(documentKey, available),
    view: restoreWorkSpaceView(documentKey),
  };
}

export function useWorkSpaceValue({
  open,
  toggle,
  documentId,
  initialSessionId,
}: WorkSpacePanelControls): WorkSpaceValue {
  const documentKey = useAgentDocumentKey(documentId);
  const service = useOptionalAgentSessionService();
  const documentSync = useDocumentSync();
  const queryCache = useAgentQueryCache();
  const modelsQuery = useAgentModels();
  const sessionsQuery = useAgentSessions(documentId);
  const captureEditorContext = useAgentEditorContext();
  // The view and its panel presentation form one publication generation, owned
  // per document: another document gets its own owner, restored from storage,
  // during render, so a pending request publishes only to its own document.
  const available = service !== null;
  const [presentationOwner, setPresentationOwner] = useState(() =>
    createWorkSpacePresentation(
      service && initialSessionId
        ? withChatOpen(restoredPresentation(documentKey, available), {
            kind: 'chat',
            sessionId: initialSessionId,
          })
        : restoredPresentation(documentKey, available),
    ),
  );
  const [draftChat, setDraftChat] = useState<DraftChat | null>(null);
  if (presentationOwner.getSnapshot().documentKey !== documentKey) {
    setDraftChat(null);
    setPresentationOwner(
      createWorkSpacePresentation(restoredPresentation(documentKey, available)),
    );
  }
  const presentation = useSyncExternalStore(
    presentationOwner.subscribe,
    presentationOwner.getSnapshot,
  );
  const openChatIds = useSyncExternalStore(
    presentationOwner.subscribe,
    presentationOwner.getOpenChats,
  );
  const chatNames = useSyncExternalStore(
    service?.chatNames.subscribe ?? subscribeToNothing,
    service?.chatNames.getSnapshot ?? noChatNames,
  );
  const chatStatus = useSyncExternalStore(
    service?.chatNews.subscribe ?? subscribeToNothing,
    service?.chatNews.getSnapshot ?? noChatStatus,
  );
  const setPresentation = presentationOwner.set;
  const updateOpenChats = presentationOwner.updateOpenChats;
  const view = presentation.view;
  useLayoutEffect(() => {
    if (!service || view.kind !== 'new-chat' || !view.draft) return;
    // Only the published recovery can restore a failed canvas prompt.
    service.drafts.get(documentKey, null).restoreFailedPrompt(view.draft);
  }, [documentKey, service, view]);
  /** Show `view` in the chat column, opening it. */
  const setView = useCallback(
    (view: WorkSpaceView) => {
      setPresentation((current) => withChatOpen(current, view));
    },
    [setPresentation],
  );
  const publishView = useCallback(
    (admission: WorkSpacePresentation, view: WorkSpaceView) => {
      if (view.kind === 'chat') {
        const now = presentationOwner.getSnapshot();
        // Another unsent chat on screen has the draft's tab by now.
        if (now === admission || now.view.kind === 'chat')
          updateOpenChats((ids) => sentDraftChat(ids, view.sessionId));
      }
      setPresentation((current) =>
        current === admission && current.chatOpen
          ? { ...current, view }
          : current,
      );
    },
    [presentationOwner, setPresentation, updateOpenChats],
  );
  const catalog = service ? modelsQuery.data : undefined;
  const listed = service ? sessionsQuery.data : undefined;
  const [filePanelView, setFilePanelView] = useState<FilePanelView>('tokens');

  return useMemo((): WorkSpaceValue => {
    const { chatOpen } = presentation;
    const toggleChat = () => {
      if (!service) return;
      if (!chatOpen) observeFeature('agent.panel');
      setPresentation((current) =>
        current.chatOpen
          ? { ...current, chatOpen: false }
          : withChatOpen(current),
      );
    };
    const models = catalog?.models ?? [];
    const available = modelPickerChoices(models);
    const sessions = (listed ?? []).map((session) => ({
      id: session.sessionId,
      createdAt: session.createdAt,
      title:
        chatNames[session.sessionId] ||
        agentSessionDisplayTitle(session.title ?? '') ||
        AGENT_SESSION_UNTITLED,
      running:
        session.lastTurn !== null &&
        ACTIVE_STATUSES.has(session.lastTurn.status),
      status: chatStatus(session),
    }));
    const shownId = view.kind === 'chat' ? view.sessionId : null;
    const openChats = openChatIds.flatMap((id): OpenChat[] => {
      if (id === null) return [{ id, title: DRAFT_TITLE, running: false }];
      const session = sessions.find((candidate) => candidate.id === id);
      if (session) return [session];
      // Not listed yet, or no longer: only the one on screen needs its tab.
      return id === shownId
        ? [{ id, title: SHOWN_CHAT_TITLE, running: false }]
        : [];
    });
    return {
      filePanelOpen: open,
      tokensOpen: open && filePanelView === 'tokens',
      componentsOpen: open && filePanelView === 'components',
      filePanelView,
      chatOpen: chatOpen && !!service,
      view,
      documentId,
      sessions,
      draftChat,
      openChats,
      canCreateChat: available.length > 0,
      toggleChat,
      newChat(modelId = null) {
        if (!service) return;
        observeFeature('agent.panel');
        // The one being sent keeps its tab beside the new one.
        const sending = draftChat?.pendingSessionId;
        if (sending) updateOpenChats((ids) => sentDraftChat(ids, sending));
        // One unsent chat at a time: asking for another goes back to it, on the model asked
        // for if any. A draft already sending its first message is a chat of its own, so a
        // new one replaces it here.
        const draft: DraftChat =
          draftChat && !draftChat.pendingSessionId
            ? { ...draftChat, modelId: modelId ?? draftChat.modelId }
            : {
                id: null,
                modelId,
                title: AGENT_SESSION_UNTITLED,
                createdAt: new Date().toISOString(),
                running: false as const,
              };
        setDraftChat(draft);
        setView({ kind: 'new-chat', modelId: draft.modelId });
      },
      selectSession(sessionId) {
        observeFeature('agent.panel');
        if (sessionId === null) {
          setView({ kind: 'new-chat', modelId: draftChat?.modelId ?? null });
          return;
        }
        if (!sessions.some((session) => session.id === sessionId)) return;
        setView({ kind: 'chat', sessionId });
      },
      renameSession(sessionId, name) {
        service?.chatNames.rename(sessionId, name);
      },
      closeChat(id) {
        const index = openChats.findIndex((chat) => chat.id === id);
        if (index < 0) return;
        updateOpenChats((ids) => ids.filter((open) => open !== id));
        if (id === null)
          setDraftChat((current) =>
            current?.pendingSessionId ? current : null,
          );
        if (id !== shownId) return;
        const rest = openChats.filter((chat) => chat.id !== id);
        const next = rest[Math.min(index, rest.length - 1)];
        if (!next)
          setPresentation((current) => ({
            ...current,
            chatOpen: false,
            view: NEW_CHAT,
          }));
        else if (next.id === null)
          setView({ kind: 'new-chat', modelId: draftChat?.modelId ?? null });
        else setView({ kind: 'chat', sessionId: next.id });
      },
      linkDraftSession(sessionId) {
        // The server can list the session before its first message finishes sending.
        setDraftChat((current) =>
          current && current === draftChat
            ? { ...current, pendingSessionId: sessionId }
            : current,
        );
      },
      openSession(sessionId) {
        if (!service) return;
        // A late first send must not retire a newer draft.
        setDraftChat((current) =>
          current === draftChat || current?.pendingSessionId === sessionId
            ? null
            : current,
        );
        publishView(presentation, { kind: 'chat', sessionId });
      },
      showSession(sessionId) {
        if (!service) return;
        setView({ kind: 'chat', sessionId });
      },
      startChat(content, modelId, onSettled, options) {
        const model =
          available.find((candidate) => candidate.id === modelId) ??
          available[0];
        const picked = options?.attachments ?? [];
        const attachable =
          service?.attachmentsAvailable?.(documentId) !== false;
        const attachments = attachable ? picked : [];
        const text = agentMessageText(content, attachments).trim();
        if (
          !service ||
          !model ||
          (text.length === 0 && attachments.length === 0)
        ) {
          if (service && model && picked.length > 0)
            notify(ATTACHMENTS_NOT_SENT_NOTICE, { severity: 'warning' });
          onSettled?.(null);
          return false;
        }
        if (attachments.length < picked.length)
          notify(ATTACHMENTS_NOT_SENT_NOTICE, { severity: 'warning' });
        else if (
          model.vision === false &&
          attachments.some((attachment) => attachment.kind === 'image')
        )
          notify(IMAGES_NOT_VISIBLE_NOTICE);
        // Admission includes the opening requested by this command. That initial
        // false -> true transition is valid; later close/reopen changes the owner.
        const admission = withChatOpen(presentation, {
          kind: 'new-chat',
          modelId: model.id,
        });
        setPresentation(admission);
        const editorContext = captureEditorContext();
        void (async () => {
          const doc = getCurrentDoc();
          const launch = captureAgentChatLaunch(service, documentId);
          await documentSync?.waitForReady(documentId);
          if (getCurrentDoc() !== doc) throw new WorkspaceEditDeniedError();
          return startAgentChat(
            service,
            {
              documentId,
              model,
              text,
              editorContext,
              ...(attachments.length ? { attachments } : {}),
            },
            launch,
          );
        })().then(
          ({ sessionId }) => {
            void queryCache.refreshSessions(documentId);
            publishView(admission, { kind: 'chat', sessionId });
            onSettled?.(sessionId);
          },
          (error: unknown) => {
            // The draft keeps its files, so a retry from the composer sends them again.
            if (attachments.length > 0) {
              const draft = service.drafts.get(documentKey, null);
              draft.setText(content);
              draft.setAttachments(attachments);
              attachments.forEach(draft.loadPreview);
            }
            publishView(admission, {
              kind: 'new-chat',
              modelId: model.id,
              draft: attachments.length < picked.length ? text : content,
              error: agentFailureMessage(error, GENERIC_DELIVERY_FAILURE),
            });
            onSettled?.(null);
          },
        );
        return true;
      },
      showTokens() {
        observeFeature('tokens.panel');
        setFilePanelView('tokens');
        // The other view open: switch to this one rather than close.
        if (!open || filePanelView === 'tokens') toggle();
      },
      showComponents() {
        // The key the retired Components tool reported, kept so a server
        // on the current contract accepts it.
        observeFeature('tool.components');
        setFilePanelView('components');
        if (!open || filePanelView === 'components') toggle();
      },
      reset() {
        setDraftChat(null);
        updateOpenChats(() => []);
        setPresentation((current) => ({
          ...current,
          chatOpen: false,
          view: NEW_CHAT,
        }));
      },
    };
  }, [
    chatNames,
    chatStatus,
    documentKey,
    open,
    toggle,
    filePanelView,
    view,
    documentId,
    catalog,
    listed,
    draftChat,
    openChatIds,
    updateOpenChats,
    service,
    documentSync,
    queryCache,
    captureEditorContext,
    presentation,
    setView,
    publishView,
    setPresentation,
  ]);
}

export function useWorkSpace(): WorkSpaceValue {
  const value = use(WorkSpaceContext);
  if (!value)
    throw new Error('useWorkSpace must be used within the editor layout');
  return value;
}
