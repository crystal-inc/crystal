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
  modelCatalogNotice,
  type AgentModelCatalogStatus,
  type AiNotice,
} from '@/features/ai-agent/domain/aiNotices';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import {
  captureAgentChatLaunch,
  startAgentChat,
} from '@/features/agent/application/startAgentChat';
import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  createWorkSpacePresentation,
  restoreWorkSpaceView,
  restoreAgentsPanels,
  type WorkSpacePresentation,
  type WorkSpaceView,
} from '@/features/editor/core/workspace/workSpacePresentation';
export type { WorkSpaceView } from '@/features/editor/core/workspace/workSpacePresentation';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { WorkspaceEditDeniedError } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useAgentQueryCache } from '@/features/agent/queries/useAgentQueryCache';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { agentMessageText } from '@/features/agent/domain/agentDraft';
import { agentSessionDisplayTitle } from '@/features/agent/domain/agentSessionTitle';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { notify } from '@repo/ui-kit/feedback/notify';

export interface WorkSpaceSessionItem {
  readonly id: string;
  readonly title: string;
  readonly running: boolean;
}

/** What the left work-space panel shows. */
export type LeftWorkSpaceView = 'tokens' | 'components';

export interface WorkSpaceValue {
  /** The left work-space panel, whichever view it shows. */
  readonly leftOpen: boolean;
  /** The Tokens panel, docked on the left. */
  readonly tokensOpen: boolean;
  /** The Components panel, docked on the left in the Tokens panel's place. */
  readonly componentsOpen: boolean;
  readonly leftView: LeftWorkSpaceView;
  /** The Agents panel's chat list. */
  readonly listOpen: boolean;
  /** The Agents panel's chat column. Either column can be open without the other. */
  readonly chatOpen: boolean;
  /** Whether any of the Agents panel is on screen. */
  readonly agentsOpen: boolean;
  readonly view: WorkSpaceView;
  readonly documentId: string;
  /** This document's agent sessions (server state), newest first as the server lists them. */
  readonly sessions: readonly WorkSpaceSessionItem[];
  readonly canCreateChat: boolean;
  readonly modelCatalogNotice: AiNotice | null;
  reloadModels(): void;
  getTaskModelId(): Promise<string | null>;
  /** Show the chat column on the chat it last showed. */
  openChat(): void;
  /** The titlebar's Agents: close whatever of the panel is open, else show the list. */
  toggleAgents(): void;
  toggleList(): void;
  toggleChat(): void;
  newChat(modelId?: string | null): void;
  selectSession(sessionId: string): void;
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
  /** Start a separate, visible task through the same launch and recovery path as the composer. */
  startTask(
    content: string,
    modelId?: string,
    signal?: AbortSignal,
    presentation?: import('@repo/api-contracts').AgentMessagePresentation,
  ): Promise<Readonly<{ sessionId: string; turnId: string }>>;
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
  /** The left panel's open state and toggle. */
  readonly open: boolean;
  toggle(): void;
  readonly documentId: string;
  readonly initialSessionId?: string;
  readonly mode?: EditorMode;
}

const ACTIVE_STATUSES = new Set(['queued', 'running']);

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

const NEW_CHAT: WorkSpaceView = { kind: 'new-chat', modelId: null };

export function useWorkSpaceValue({
  open,
  toggle,
  documentId,
  initialSessionId,
  mode = 'design',
}: WorkSpacePanelControls): WorkSpaceValue {
  const documentKey = useAgentDocumentKey(documentId);
  const binding = useOptionalWorkspaceDocumentBinding();
  const libraryId =
    binding?.ref.workspaceId === documentId &&
    binding.ref.origin.kind === 'local'
      ? binding.ref.origin.libraryId
      : undefined;
  const service = useOptionalAgentSessionService();
  const documentSync = useDocumentSync();
  const queryCache = useAgentQueryCache();
  const modelsQuery = useAgentModels();
  const sessionsQuery = useAgentSessions(documentId);
  const captureEditorContext = useAgentEditorContext();
  // The view and its panel presentation form one publication generation.
  // Reconcile an external close/reopen during render, before children commit,
  // so pending requests cannot replace the reader's newer presentation.
  const restore = () =>
    restoreAgentsPanels(documentKey, mode, service !== null, mode === 'code');
  const [presentationOwner] = useState(() =>
    createWorkSpacePresentation({
      ...restore(),
      documentId,
      documentKey,
      mode,
      ...(service && initialSessionId ? { chatOpen: true } : {}),
      view:
        service && initialSessionId
          ? { kind: 'chat', sessionId: initialSessionId }
          : restoreWorkSpaceView(documentKey),
    }),
  );
  const snapshot = useSyncExternalStore(
    presentationOwner.subscribe,
    presentationOwner.getSnapshot,
  );
  const setPresentation = presentationOwner.set;
  const presentation = useMemo<WorkSpacePresentation>(() => {
    if (snapshot.documentKey !== documentKey)
      return {
        ...restoreAgentsPanels(
          documentKey,
          mode,
          service !== null,
          mode === 'code',
        ),
        documentId,
        documentKey,
        mode,
        view: restoreWorkSpaceView(documentKey),
      };
    if (snapshot.mode !== mode)
      return {
        ...snapshot,
        ...restoreAgentsPanels(
          documentKey,
          mode,
          service !== null,
          mode === 'code',
        ),
        documentId,
        mode,
      };
    return snapshot.documentId !== documentId
      ? { ...snapshot, documentId }
      : snapshot;
  }, [snapshot, documentKey, documentId, mode, service]);
  useLayoutEffect(() => {
    setPresentation(presentation);
  }, [presentation, setPresentation]);
  const view = presentation.view;
  useLayoutEffect(() => {
    if (!service || view.kind !== 'new-chat' || !view.draft) return;
    // Only the published recovery can restore a failed canvas prompt.
    service.drafts.get(documentKey, null).restoreFailedPrompt(view.draft);
  }, [documentKey, service, view]);
  /** Show `view` in the chat column, opening it. */
  const setView = useCallback(
    (view: WorkSpaceView) => {
      setPresentation((current) => ({ ...current, view, chatOpen: true }));
    },
    [setPresentation],
  );
  const publishView = useCallback(
    (admission: WorkSpacePresentation, view: WorkSpaceView) => {
      setPresentation((current) =>
        current === admission && current.chatOpen
          ? { ...current, view }
          : current,
      );
    },
    [setPresentation],
  );
  const catalog = service ? modelsQuery.data : undefined;
  const catalogFailed = modelsQuery.isError;
  const refetchModels = modelsQuery.refetch;
  const listed = service ? sessionsQuery.data : undefined;
  const [leftView, setLeftView] = useState<LeftWorkSpaceView>('tokens');

  return useMemo((): WorkSpaceValue => {
    const { listOpen, chatOpen } = presentation;
    const models = catalog?.models ?? [];
    const catalogStatus: AgentModelCatalogStatus = catalog
      ? 'ready'
      : catalogFailed
        ? 'error'
        : 'loading';
    const available = modelPickerChoices(models);
    const sessions = (listed ?? []).map((session) => ({
      id: session.sessionId,
      title: session.title
        ? agentSessionDisplayTitle(session.title) || AGENT_SESSION_UNTITLED
        : AGENT_SESSION_UNTITLED,
      running:
        session.lastTurn !== null &&
        ACTIVE_STATUSES.has(session.lastTurn.status),
    }));
    const launchChat = (
      content: string,
      modelId?: string,
      signal?: AbortSignal,
      messagePresentation?: import('@repo/api-contracts').AgentMessagePresentation,
      options?: StartChatOptions,
    ) => {
      const model =
        available.find((candidate) => candidate.id === modelId) ?? available[0];
      const picked = options?.attachments ?? [];
      const attachable = service?.attachmentsAvailable?.(documentId) !== false;
      const attachments = attachable ? picked : [];
      const text = agentMessageText(content, attachments).trim();
      if (!service || !model || (!text && attachments.length === 0)) {
        if (service && model && picked.length > 0)
          notify(ATTACHMENTS_NOT_SENT_NOTICE, { severity: 'warning' });
        return null;
      }
      if (attachments.length < picked.length)
        notify(ATTACHMENTS_NOT_SENT_NOTICE, { severity: 'warning' });
      else if (
        model.vision === false &&
        attachments.some((attachment) => attachment.kind === 'image')
      )
        notify(IMAGES_NOT_VISIBLE_NOTICE);
      const admission: WorkSpacePresentation = {
        listOpen,
        chatOpen: true,
        mode,
        documentId,
        documentKey,
        view: { kind: 'new-chat', modelId: model.id },
      };
      setPresentation(admission);
      const editorContext = captureEditorContext();
      return (async () => {
        signal?.throwIfAborted();
        const doc = getCurrentDoc();
        const launch = captureAgentChatLaunch(service, documentId);
        await documentSync?.waitForReady(documentId);
        signal?.throwIfAborted();
        if (getCurrentDoc() !== doc) throw new WorkspaceEditDeniedError();
        return startAgentChat(
          service,
          {
            documentId,
            model,
            text,
            ...(messagePresentation
              ? { presentation: messagePresentation }
              : {}),
            editorContext,
            ...(attachments.length ? { attachments } : {}),
            ...(signal ? { signal } : {}),
          },
          launch,
        );
      })().then(
        (started) => {
          void queryCache.refreshSessions(documentId);
          publishView(admission, {
            kind: 'chat',
            sessionId: started.sessionId,
          });
          return started;
        },
        (error: unknown) => {
          if (attachments.length > 0) {
            const draft = service.drafts.get(documentKey, null);
            draft.setText(content);
            draft.setAttachments(attachments);
            attachments.forEach(draft.loadPreview);
          }
          publishView(admission, {
            kind: 'new-chat',
            modelId: model.id,
            draft:
              messagePresentation === 'hidden'
                ? ''
                : attachments.length < picked.length
                  ? text
                  : content,
            error: agentFailureMessage(error, GENERIC_DELIVERY_FAILURE),
          });
          throw error;
        },
      );
    };
    return {
      leftOpen: open,
      tokensOpen: open && leftView === 'tokens',
      componentsOpen: open && leftView === 'components',
      leftView,
      listOpen: listOpen && !!service,
      chatOpen: chatOpen && !!service,
      agentsOpen: (listOpen || chatOpen) && !!service,
      view,
      documentId,
      sessions,
      canCreateChat: available.length > 0,
      modelCatalogNotice: service
        ? modelCatalogNotice({
            status: catalogStatus,
            models,
            diagnostics: catalog?.diagnostics ?? [],
          })
        : null,
      reloadModels() {
        if (service) void refetchModels();
      },
      async getTaskModelId() {
        if (view.kind === 'new-chat' && view.modelId) return view.modelId;
        const current = service
          ? await service.listSessions(documentId, libraryId)
          : listed;
        if (view.kind === 'chat')
          return (
            current?.find((session) => session.sessionId === view.sessionId)
              ?.model.id ??
            queryCache.openedSessionModel(documentId, view.sessionId) ??
            null
          );
        return current?.[0]?.model.id ?? null;
      },
      openChat() {
        if (!service) return;
        setPresentation((current) => ({ ...current, chatOpen: true }));
      },
      toggleAgents() {
        if (!service) return;
        observeFeature('agent.panel');
        setPresentation((current) =>
          current.listOpen || current.chatOpen
            ? { ...current, listOpen: false, chatOpen: false }
            : { ...current, listOpen: true },
        );
      },
      toggleList() {
        if (!service) return;
        setPresentation((current) => ({
          ...current,
          listOpen: !current.listOpen,
        }));
      },
      toggleChat() {
        if (!service) return;
        setPresentation((current) => ({
          ...current,
          chatOpen: !current.chatOpen,
        }));
      },
      newChat(modelId = null) {
        if (!service) return;
        setView({ kind: 'new-chat', modelId });
      },
      selectSession(sessionId) {
        if (!sessions.some((session) => session.id === sessionId)) return;
        setView({ kind: 'chat', sessionId });
      },
      openSession(sessionId) {
        if (!service) return;
        publishView(presentation, { kind: 'chat', sessionId });
      },
      showSession(sessionId) {
        if (!service) return;
        setView({ kind: 'chat', sessionId });
      },
      startChat(content, modelId, onSettled, options) {
        const started = launchChat(
          content,
          modelId,
          undefined,
          undefined,
          options,
        );
        if (!started) {
          onSettled?.(null);
          return false;
        }
        void started.then(
          ({ sessionId }) => onSettled?.(sessionId),
          () => onSettled?.(null),
        );
        return true;
      },
      startTask(content, modelId, signal, presentation) {
        return (
          launchChat(content, modelId, signal, presentation) ??
          Promise.reject(new Error('No available AI model for this task.'))
        );
      },
      showTokens() {
        observeFeature('tokens.panel');
        setLeftView('tokens');
        // The other view open: switch to this one rather than close.
        if (!open || leftView === 'tokens') toggle();
      },
      showComponents() {
        // The key the retired Components tool reported, kept so a server
        // on the current contract accepts it.
        observeFeature('tool.components');
        setLeftView('components');
        if (!open || leftView === 'components') toggle();
      },
      reset() {
        setPresentation((current) => ({
          ...current,
          listOpen: false,
          chatOpen: false,
          view: NEW_CHAT,
        }));
      },
    };
  }, [
    documentKey,
    libraryId,
    mode,
    open,
    toggle,
    leftView,
    view,
    documentId,
    catalog,
    catalogFailed,
    refetchModels,
    listed,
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
