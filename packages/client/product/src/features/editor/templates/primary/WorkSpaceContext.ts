import { AGENT_MAX_SELECTED_IDS } from '@repo/api-contracts';
import { createContext, use, useMemo, useRef, useState } from 'react';
import {
  AGENT_SESSION_UNTITLED,
  agentFailureMessage,
  GENERIC_DELIVERY_FAILURE,
  modelCatalogNotice,
  type AgentModelCatalogStatus,
  type AiNotice,
} from '@/features/ai-agent/domain/aiNotices';
import { startAgentChat } from '@/features/agent/application/startAgentChat';
import { useAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useAgentQueryCache } from '@/features/agent/queries/useAgentQueryCache';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { usePages, useSelectedIds } from '@/features/editor/core/hooks';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';

/**
 * What the work space shows: the Tokens panel, one agent session, or a draft — a chat that has no
 * session yet because a session pins its model at creation (spec §3).
 */
export type WorkSpaceView =
  | { readonly kind: 'tokens' }
  | { readonly kind: 'chat'; readonly sessionId: string }
  | { readonly kind: 'new-chat'; readonly modelId: string | null; readonly draft?: string; readonly error?: string };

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
  /** Why no chat can be started right now, or `null` while one can. */
  readonly modelCatalogNotice: AiNotice | null;
  reloadModels(): void;
  newChat(modelId?: string | null): void;
  selectSession(sessionId: string): void;
  /** Show a session that may not be listed yet (just created). */
  openSession(sessionId: string): void;
  /** The canvas prompt's hand-off: a new session with this first message. */
  startChat(content: string, modelId?: string): boolean;
  /** TOGGLE the Tokens panel — the workspace-actions button's verb. */
  showTokens(): void;
  reset(): void;
}

interface WorkSpacePanelControls {
  readonly open: boolean;
  toggle(): void;
  readonly documentId: string;
  readonly initialSessionId?: string;
}

const ACTIVE_STATUSES = new Set(['queued', 'running']);

export const WorkSpaceContext = createContext<WorkSpaceValue | null>(null);

export function useWorkSpaceValue({ open, toggle, documentId, initialSessionId }: WorkSpacePanelControls): WorkSpaceValue {
  const service = useAgentSessionService();
  const documentSync = useDocumentSync();
  const queryCache = useAgentQueryCache();
  const modelsQuery = useAgentModels();
  const sessionsQuery = useAgentSessions(documentId);
  const { activePageId } = usePages();
  const selectedIds = useSelectedIds();
  const viewGeneration = useRef(0);
  const [view, setView] = useState<WorkSpaceView>(() =>
    initialSessionId ? { kind: 'chat', sessionId: initialSessionId } : { kind: 'tokens' },
  );
  const catalog = modelsQuery.data;
  const catalogFailed = modelsQuery.isError;
  const refetchModels = modelsQuery.refetch;
  const listed = sessionsQuery.data;

  return useMemo((): WorkSpaceValue => {
    const ensureOpen = () => {
      if (!open) toggle();
    };
    const status: AgentModelCatalogStatus = catalog ? 'ready' : catalogFailed ? 'error' : 'loading';
    const models = catalog?.models ?? [];
    const available = models.filter((model) => model.availability === 'available');
    const sessions = (listed ?? []).map((session) => ({
      id: session.sessionId,
      title: session.title ?? AGENT_SESSION_UNTITLED,
      running: session.lastTurn !== null && ACTIVE_STATUSES.has(session.lastTurn.status),
    }));
    return {
      open,
      view,
      documentId,
      sessions,
      canCreateChat: available.length > 0,
      modelCatalogNotice: modelCatalogNotice({ status, models, diagnostics: catalog?.diagnostics ?? [] }),
      reloadModels: () => void refetchModels(),
      newChat(modelId = null) {
        viewGeneration.current += 1;
        setView({ kind: 'new-chat', modelId });
        ensureOpen();
      },
      selectSession(sessionId) {
        if (!sessions.some((session) => session.id === sessionId)) return;
        viewGeneration.current += 1;
        setView({ kind: 'chat', sessionId });
        ensureOpen();
      },
      openSession(sessionId) {
        viewGeneration.current += 1;
        setView({ kind: 'chat', sessionId });
        ensureOpen();
      },
      startChat(content, modelId) {
        const model = available.find((candidate) => candidate.id === modelId) ?? available[0];
        const text = content.trim();
        if (!model || text.length === 0) return false;
        const generation = ++viewGeneration.current;
        setView({ kind: 'new-chat', modelId: model.id });
        ensureOpen();
        void (async () => {
          await documentSync?.waitForReady(documentId);
          return startAgentChat(service, {
            documentId,
            model,
            text,
            editorContext: { pageId: activePageId ?? null, selectedIds: [...selectedIds].slice(0, AGENT_MAX_SELECTED_IDS) },
          });
        })().then(
          ({ sessionId }) => {
            void queryCache.refreshSessions(documentId);
            setView((current) => current.kind === 'new-chat' && viewGeneration.current === generation
              ? { kind: 'chat', sessionId } : current);
          },
          (error: unknown) =>
            setView((current) =>
              current.kind === 'new-chat' && viewGeneration.current === generation
                ? { kind: 'new-chat', modelId: model.id, draft: content, error: agentFailureMessage(error, GENERIC_DELIVERY_FAILURE) }
                : current,
            ),
        );
        return true;
      },
      showTokens() {
        viewGeneration.current += 1;
        if (open && view.kind === 'tokens') {
          toggle();
          return;
        }
        setView({ kind: 'tokens' });
        ensureOpen();
      },
      reset() {
        viewGeneration.current += 1;
        setView({ kind: 'tokens' });
      },
    };
  }, [open, toggle, view, documentId, catalog, catalogFailed, refetchModels, listed, service, documentSync, queryCache, activePageId, selectedIds]);
}

export function useWorkSpace(): WorkSpaceValue {
  const value = use(WorkSpaceContext);
  if (!value) throw new Error('useWorkSpace must be used within the editor layout');
  return value;
}
