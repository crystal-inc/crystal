import {
  AGENT_MAX_SELECTED_IDS,
  type AgentEditorContext,
} from '@repo/api-contracts';
import { useAgentDocumentKey } from './useAgentDocumentKey';
import { nodeSceneTargets } from '@repo/engine/scene';
import { useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { agentMessageText, removeDraftAttachment } from '../domain/agentDraft';
import {
  AGENT_STREAM_CLOSED_NOTICE,
  AGENT_STREAM_RECONNECTING_NOTICE,
  AGENT_CONNECTION_LOST_NOTICE,
  AGENT_RETRY_CONTEXT_UNAVAILABLE,
  AGENT_TURN_STOPPING_NOTICE,
  agentFailureMessage,
  composerNotices,
  GENERIC_DELIVERY_FAILURE,
  type AgentModelCatalogStatus,
  type AiNotice,
} from '@/features/ai-agent/domain/aiNotices';
import {
  usePages,
  useSceneGraph,
  useSelectedIds,
  useSelectionActions,
} from '@/features/editor/core/hooks';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { getClientHost, type PickedFile } from '@/platform';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import {
  captureAgentChatLaunch,
  startAgentChat,
} from '../application/startAgentChat';
import {
  attachmentFromLink,
  attachmentFromPickedFile,
  mergeAttachments,
} from '../domain/agentAttachments';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { useAgentSessionService } from '../context/AgentSessionContext';
import {
  buildAgentChatView,
  type AgentChatActions,
  type AgentChatMeta,
  type AgentChatState,
} from '../domain/agentChatView';
import { activeAgentTurn } from '../domain/agentTimeline';
import { useAgentQueryCache } from '../queries/useAgentQueryCache';
import { useAgentModels } from '../queries/useAgentModels';
import { useAgentSessions } from '../queries/useAgentSessions';
import {
  useAgentTimeline,
  useAgentTimelineReplaying,
} from './useAgentTimeline';
import { useLocalAgentDocumentStatus } from './useLocalAgentDocumentStatus';

export interface UseAgentChatInput {
  readonly documentId: string;
  /** A draft has no session until its first message pins a model. */
  readonly sessionId: string | null;
  readonly draftModelId: string | null;
  readonly initialDraft?: string;
  readonly initialError?: string | null;
  onOpenSession(sessionId: string): void;
  onNewChat(modelId: string | null): void;
}

export interface AgentChatCoreValue {
  readonly state: AgentChatState;
  readonly actions: Omit<AgentChatActions, 'undoTurn' | 'zoomToFrame'>;
  readonly meta: Omit<AgentChatMeta, 'undoableTurnIds'>;
}

/** Session and draft chat behavior shared by any editor-specific Undo strategy. */
export function useAgentChatCore(input: UseAgentChatInput): AgentChatCoreValue {
  const service = useAgentSessionService();
  const documentSync = useDocumentSync();
  const queryCache = useAgentQueryCache();
  const modelsQuery = useAgentModels();
  const sessionsQuery = useAgentSessions(input.documentId);
  // Showing the panel is what mirrors a local document into the on-device agent.
  const onDeviceStatus = useLocalAgentDocumentStatus(input.documentId);
  const attachmentsAvailable =
    service.attachmentsAvailable?.(input.documentId) ?? true;
  const snapshot = useAgentTimeline(input.sessionId, input.documentId);
  const replaying = useAgentTimelineReplaying(input.sessionId);
  const { activePageId } = usePages();
  const selectedIds = useSelectedIds();
  const graph = useSceneGraph();
  const { setSelection } = useSelectionActions();
  const documentKey = useAgentDocumentKey(input.documentId);
  const composer = service.drafts.get(
    documentKey,
    input.sessionId,
    input.initialDraft,
  );
  const { text: draft, attachments } = useStore(composer.store);
  const setDraft = composer.setText;
  const replaceAttachments = composer.setAttachments;
  const readAttachments = () => composer.store.getState().attachments;
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [submissionError, setSubmissionError] = useState<string | null>(
    input.initialError ?? null,
  );

  const turns = buildAgentChatView(snapshot);
  const catalog = modelsQuery.data;
  const models = catalog?.models ?? [];
  const diagnostics = catalog?.diagnostics ?? [];
  const catalogStatus: AgentModelCatalogStatus = catalog
    ? 'ready'
    : modelsQuery.isError
      ? 'error'
      : 'loading';
  const available = models.filter(
    (model) => model.availability === 'available',
  );
  const session =
    sessionsQuery.data?.find(
      (candidate) => candidate.sessionId === input.sessionId,
    ) ?? null;
  const selectedModelId =
    session?.model.id ??
    (input.sessionId === null
      ? undefined
      : queryCache.openedSessionModel(input.documentId, input.sessionId)) ??
    (input.draftModelId !== null &&
    available.some((model) => model.id === input.draftModelId)
      ? input.draftModelId
      : (available[0]?.id ?? ''));
  const latest = turns.at(-1) ?? null;
  const activeTurnId =
    activeAgentTurn(snapshot.timeline)?.turnId ??
    snapshot.pending.at(-1)?.turnId;
  const stopping = useSyncExternalStore(
    service.subscribeStatus,
    () => activeTurnId !== undefined && service.isStopping(activeTurnId),
  );
  const deviceConnection = useSyncExternalStore(service.subscribeStatus, () =>
    service.getConnectionStatus(input.sessionId, input.documentId),
  );
  const connectionLost =
    snapshot.connection === 'lost' || deviceConnection === 'lost';
  const running =
    activeAgentTurn(snapshot.timeline) !== null || (latest?.pending ?? false);
  const retryableTurnId =
    !running &&
    !sending &&
    latest !== null &&
    (latest.phase === 'failed' || latest.phase === 'cancelled') &&
    latest.userText !== null
      ? latest.turnId
      : null;

  const editorContext = () => ({
    pageId: activePageId || null,
    selectedIds: [...selectedIds].slice(0, AGENT_MAX_SELECTED_IDS),
  });
  const refreshSessions = () =>
    void queryCache.refreshSessions(input.documentId);

  const loadPreview = composer.loadPreview;
  const addPickedFiles = (
    files: readonly PickedFile[],
  ): readonly AiAttachmentRef[] => {
    const selected = files.map(attachmentFromPickedFile);
    const next = mergeAttachments(readAttachments(), selected);
    replaceAttachments(next);
    selected.forEach(loadPreview);
    return selected.map(
      (file) =>
        next.find(
          (item) =>
            item.id === file.id || (file.path && item.path === file.path),
        ) ?? file,
    );
  };

  const deliver = async (
    text: string,
    selectedAttachments: readonly AiAttachmentRef[] = attachments,
    existingAttachmentIds: readonly string[] = [],
    existingLocalFiles: readonly import('@repo/api-contracts').AgentLocalFile[] = [],
    fileMentions: readonly import('@repo/api-contracts').AgentFileMention[] = [],
    context: AgentEditorContext = editorContext(),
  ): Promise<boolean> => {
    const trimmed = text.trim();
    if (trimmed.length === 0 || sendingRef.current) return false;
    sendingRef.current = true;
    setSending(true);
    setSubmissionError(null);
    try {
      if (input.sessionId === null) {
        const model = available.find(
          (candidate) => candidate.id === selectedModelId,
        );
        if (!model) throw new Error('AI_EXECUTION_UNAVAILABLE');
        const launch = captureAgentChatLaunch(service, input.documentId);
        await documentSync?.waitForReady(input.documentId);
        const started = await startAgentChat(
          service,
          {
            documentId: input.documentId,
            model,
            text: trimmed,
            editorContext: context,
            ...(selectedAttachments.length
              ? { attachments: selectedAttachments }
              : {}),
          },
          launch,
        );
        queryCache.rememberOpenedSessionModel(
          input.documentId,
          started.sessionId,
          model.id,
        );
        refreshSessions();
        input.onOpenSession(started.sessionId);
      } else {
        await service.sendMessage({
          documentId: input.documentId,
          sessionId: input.sessionId,
          text: trimmed,
          ...(fileMentions.length ? { fileMentions } : {}),
          ...(existingLocalFiles.length
            ? { localFiles: existingLocalFiles }
            : {}),
          editorContext: context,
          ...(selectedAttachments.length
            ? { attachments: selectedAttachments }
            : {}),
          ...(existingAttachmentIds.length
            ? { attachmentIds: existingAttachmentIds }
            : {}),
        });
        refreshSessions();
      }
      return true;
    } catch (error) {
      setSubmissionError(agentFailureMessage(error, GENERIC_DELIVERY_FAILURE));
      return false;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const notices: AiNotice[] = [
    ...composerNotices({
      catalog: { status: catalogStatus, models, diagnostics },
      ...(session ? { selectedModel: { models, id: session.model.id } } : {}),
      submissionFailure: submissionError,
      runInProgress: running,
      imageAttachmentsInvisible:
        attachments.some((attachment) => attachment.kind === 'image') &&
        models.find((model) => model.id === selectedModelId)?.vision === false,
      ...(onDeviceStatus === 'legacy-history-retained'
        ? { onDeviceDocument: 'legacy-history-retained' as const }
        : onDeviceStatus === 'too-large'
          ? { onDeviceDocument: 'too-large' as const }
          : onDeviceStatus === 'recovering'
            ? { onDeviceDocument: 'unavailable' as const }
            : {}),
    }),
    ...(stopping ? [AGENT_TURN_STOPPING_NOTICE] : []),
    ...(connectionLost ? [AGENT_CONNECTION_LOST_NOTICE] : []),
    ...(!connectionLost &&
    (snapshot.connection === 'reconnecting' ||
      deviceConnection === 'reconnecting')
      ? [AGENT_STREAM_RECONNECTING_NOTICE]
      : []),
    ...(snapshot.connection === 'closed' ? [AGENT_STREAM_CLOSED_NOTICE] : []),
  ];

  return {
    state: {
      turns,
      artifacts: snapshot.timeline.artifacts,
      models,
      diagnostics,
      selectedModelId,
      modelLocked: running || sending,
      running,
      connectionLost,
      sending,
      draft,
      attachments,
      attachmentsAvailable,
      notices,
      title: session?.title ?? null,
      loading: replaying,
    },
    actions: {
      setDraft,
      async send(text) {
        const sentAttachments = attachments;
        const accepted = await deliver(
          agentMessageText(text, sentAttachments),
          sentAttachments,
        );
        if (accepted) {
          composer.acceptSubmission(text, sentAttachments);
        }
        return accepted;
      },
      syncDraftAttachments(references) {
        const current = readAttachments();
        const byId = new Map(current.map((file) => [file.id, file]));
        const referencedIds = new Set(references.map((file) => file.id));
        const next = [
          ...references.map((file) => byId.get(file.id) ?? file),
          ...current.filter(
            (file) => file.kind === 'link' && !referencedIds.has(file.id),
          ),
        ];
        if (
          next.length === current.length &&
          next.every((file, index) => file === current[index])
        )
          return;
        replaceAttachments(next);
        references.filter((file) => !byId.has(file.id)).forEach(loadPreview);
      },
      async addAttachments(onAdded) {
        try {
          const files = await pickFilesWithFeedback({
            selection: 'multiple',
            ...(getClientHost().files.exposesLocalFileReferences
              ? {}
              : {
                  filters: [
                    {
                      label: 'Images and text files',
                      extensions: [
                        'png',
                        'jpg',
                        'jpeg',
                        'svg',
                        'txt',
                        'md',
                        'markdown',
                        'csv',
                        'html',
                        'htm',
                        'json',
                      ],
                    },
                  ],
                }),
          });
          if (files) {
            const added = addPickedFiles(files);
            onAdded?.(added);
          }
        } catch (error) {
          console.error('Could not select attachments', error);
        }
      },
      addPickedFiles,
      attachLink(url) {
        replaceAttachments(
          mergeAttachments(readAttachments(), [attachmentFromLink(url)]),
        );
      },
      removeAttachment(attachmentId) {
        replaceAttachments(
          readAttachments().filter((item) => item.id !== attachmentId),
        );
        setDraft((current) => removeDraftAttachment(current, attachmentId));
      },
      stop() {
        if (!activeTurnId || stopping) return;
        service
          .cancelTurn(activeTurnId)
          .catch((error: unknown) =>
            setSubmissionError(agentFailureMessage(error)),
          );
      },
      retryConnection() {
        void service
          .retryConnection(input.sessionId, input.documentId)
          .then(() => modelsQuery.refetch())
          .catch((error: unknown) =>
            setSubmissionError(agentFailureMessage(error)),
          );
      },
      retryTurn(turnId) {
        const turn = snapshot.timeline.turns.find(
          (candidate) => candidate.turnId === turnId,
        );
        if (!turn?.userText) return Promise.resolve(false);
        if (!turn.editorContext) {
          setSubmissionError(AGENT_RETRY_CONTEXT_UNAVAILABLE);
          return Promise.resolve(false);
        }
        return deliver(
          turn.userText,
          [],
          turn.attachmentIds,
          turn.localFiles ?? [],
          turn.fileMentions ?? [],
          turn.editorContext,
        );
      },
      selectModel(modelId) {
        if (modelId !== selectedModelId) input.onNewChat(modelId);
      },
      selectLayers(ids) {
        const present = ids.filter((id) => graph?.getNode(id) !== undefined);
        if (present.length > 0) setSelection(nodeSceneTargets(present));
      },
      reloadModels() {
        void modelsQuery.refetch();
      },
      dismissNotice() {
        setSubmissionError(null);
      },
    },
    meta: { sessionId: input.sessionId, retryableTurnId },
  };
}
