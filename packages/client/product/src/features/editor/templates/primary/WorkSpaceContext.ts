import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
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
import {
  captureAgentChatLaunch,
  startAgentChat,
} from '@/features/agent/application/startAgentChat';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceEditDeniedError } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useAgentQueryCache } from '@/features/agent/queries/useAgentQueryCache';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import {
  createWorkSpacePresentation,
  restoreWorkSpaceView,
  type WorkSpacePresentation,
  type WorkSpaceView,
} from '@/features/editor/core/workspace/workSpacePresentation';
export type { WorkSpaceView } from '@/features/editor/core/workspace/workSpacePresentation';

export interface WorkSpaceSessionItem {
  readonly id: string;
  readonly title: string;
  readonly running: boolean;
}

export interface WorkSpaceValue {
  readonly open: boolean;
  readonly view: WorkSpaceView;
  readonly documentId: string;
  /** This document's agent sessions (server state), newest first as the server lists them. */
  readonly sessions: readonly WorkSpaceSessionItem[];
  readonly canCreateChat: boolean;
  readonly modelCatalogNotice: AiNotice | null;
  reloadModels(): void;
  /** Reuse the current conversation's model for a separate automatic task. */
  getTaskModelId(): Promise<string | null>;
  /** Choose the current conversation or a draft; reveal=false leaves panel presentation to its owner. */
  showChat(options?: { reveal?: boolean }): void;
  newChat(modelId?: string | null): void;
  selectSession(sessionId: string): void;
  /** Publish a newly created session only while the captured chat view is still open. */
  openSession(sessionId: string): void;
  /** The canvas prompt's hand-off: a new session with this first message. */
  startChat(
    content: string,
    modelId?: string,
    onSettled?: (sessionId: string | null) => void,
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
  reset(): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  toggle(): void;
  readonly documentId: string;
  readonly initialSessionId?: string;
  readonly tokensAvailable?: boolean;
}

const ACTIVE_STATUSES = new Set(['queued', 'running']);

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({
  open,
  toggle,
  documentId,
  initialSessionId,
  tokensAvailable = true,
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
  // Derive external close/reopen changes now and publish them before paint,
  // so pending requests cannot replace the reader's newer presentation.
  const [presentationOwner] = useState(() =>
    createWorkSpacePresentation({
      open,
      documentId,
      documentKey,
      view:
        service && initialSessionId
          ? { kind: 'chat', sessionId: initialSessionId }
          : restoreWorkSpaceView(documentKey, service !== null),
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
        open,
        documentId,
        documentKey,
        view: restoreWorkSpaceView(documentKey, service !== null),
      };
    return snapshot.open !== open || snapshot.documentId !== documentId
      ? { ...snapshot, open, documentId }
      : snapshot;
  }, [snapshot, documentKey, documentId, open, service]);
  useLayoutEffect(() => {
    setPresentation(presentation);
  }, [presentation, setPresentation]);
  const view = presentation.view;
  useLayoutEffect(() => {
    if (!service || view.kind !== 'new-chat' || !view.draft) return;
    // Only the published recovery can restore a failed canvas prompt.
    service.drafts.get(documentKey, null).restoreFailedPrompt(view.draft);
  }, [documentKey, service, view]);
  const setView = useCallback(
    (view: WorkSpaceView) => {
      setPresentation((current) => ({ ...current, view }));
    },
    [setPresentation],
  );
  const publishView = useCallback(
    (admission: WorkSpacePresentation, view: WorkSpaceView) => {
      setPresentation((current) =>
        current === admission && current.open ? { ...current, view } : current,
      );
    },
    [setPresentation],
  );
  const catalog = service ? modelsQuery.data : undefined;
  const catalogFailed = modelsQuery.isError;
  const refetchModels = modelsQuery.refetch;
  const listed = service ? sessionsQuery.data : undefined;

  return useMemo((): WorkSpaceValue => {
    const ensureOpen = () => {
      if (!open) toggle();
    };
    const models = catalog?.models ?? [];
    const catalogStatus: AgentModelCatalogStatus = catalog
      ? 'ready'
      : catalogFailed
        ? 'error'
        : 'loading';
    const available = models.filter(
      (model) => model.availability === 'available',
    );
    const sessions = (listed ?? []).map((session) => ({
      id: session.sessionId,
      title: session.title ?? AGENT_SESSION_UNTITLED,
      running:
        session.lastTurn !== null &&
        ACTIVE_STATUSES.has(session.lastTurn.status),
    }));
    const launchChat = (
      content: string,
      modelId?: string,
      signal?: AbortSignal,
      messagePresentation?: import('@repo/api-contracts').AgentMessagePresentation,
    ) => {
      const model =
        available.find((candidate) => candidate.id === modelId) ?? available[0];
      const text = content.trim();
      if (!service || !model || !text) return null;
      const admission: WorkSpacePresentation = {
        open: true,
        documentId,
        documentKey,
        view: { kind: 'new-chat', modelId: model.id },
      };
      setPresentation(admission);
      ensureOpen();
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
          publishView(admission, {
            kind: 'new-chat',
            modelId: model.id,
            draft: messagePresentation === 'hidden' ? '' : content,
            error: agentFailureMessage(error, GENERIC_DELIVERY_FAILURE),
          });
          throw error;
        },
      );
    };
    return {
      open: open && (view.kind !== 'tokens' || tokensAvailable),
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
      showChat({ reveal = true } = {}) {
        if (!service) return;
        if (view.kind === 'tokens')
          setView({ kind: 'new-chat', modelId: null });
        if (reveal) ensureOpen();
      },
      newChat(modelId = null) {
        if (!service) return;
        setView({ kind: 'new-chat', modelId });
        ensureOpen();
      },
      selectSession(sessionId) {
        if (!sessions.some((session) => session.id === sessionId)) return;
        setView({ kind: 'chat', sessionId });
        ensureOpen();
      },
      openSession(sessionId) {
        if (!service) return;
        publishView(presentation, { kind: 'chat', sessionId });
      },
      startChat(content, modelId, onSettled) {
        const started = launchChat(content, modelId);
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
        if (!tokensAvailable) return;
        if (open && view.kind === 'tokens') {
          toggle();
          return;
        }
        setView({ kind: 'tokens' });
        ensureOpen();
      },
      reset() {
        setView({ kind: 'tokens' });
      },
    };
  }, [
    documentKey,
    libraryId,
    open,
    toggle,
    tokensAvailable,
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
