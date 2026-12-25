import {
  AGENT_MAX_SELECTED_IDS,
  AGENT_MESSAGE_MAX_CHARS,
  agentIdOfDeviceAdapter,
  agentMessageDelivery,
  hasAtMostCodePoints,
  splitCanvasReferences,
  type AgentEditorContext,
} from '@repo/api-contracts';
import { useAgentDocumentKey } from './useAgentDocumentKey';
import { useAgentEditorContext } from './useAgentEditorContext';
import { nodeSceneTargets } from '@repo/engine/scene';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useStore } from 'zustand';
import { agentMessageText, removeDraftAttachment } from '../domain/agentDraft';
import {
  AGENT_STREAM_CLOSED_NOTICE,
  AGENT_STREAM_RECONNECTING_NOTICE,
  AGENT_CONNECTION_LOST_NOTICE,
  AGENT_RETRY_CONTEXT_UNAVAILABLE,
  agentFailureMessage,
  composerNotices,
  GENERIC_DELIVERY_FAILURE,
  type AgentModelCatalogStatus,
  type AiNotice,
} from '@/features/ai-agent/domain/aiNotices';
import {
  deviceAgentSignIn,
  providerName,
} from '@/features/ai-agent/domain/deviceAgents';
import { deviceAdapterOf } from '@/features/ai-agent/domain/deviceOfferingId';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import {
  useSceneGraph,
  useSelectionActions,
} from '@/features/editor/core/hooks';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { getClientHost, type PickedFile } from '@/platform';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { readCanvasReferenceLabel } from '../application/canvasReferenceLabel';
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
import { modelSwitchNeedsHandoff } from '../domain/modelSwitchNeedsHandoff';
import { isAgentOutgoingDelivered } from '../domain/agentOutgoing';
import {
  agentPromptHistory,
  stepAgentPromptHistory,
  type AgentPromptHistoryPosition,
} from '../domain/agentPromptHistory';
import { useAgentCatalog } from '../queries/useAgentCatalog';
import { useAgentQueryCache } from '../queries/useAgentQueryCache';
import { useModelPickerView } from '@/features/ai-agent/core/hooks/useModelPickerView';
import { modelCatalogStatus, useAgentModels } from '../queries/useAgentModels';
import { useAgentSessions } from '../queries/useAgentSessions';
import {
  useAgentTimeline,
  useAgentTimelineReplaying,
} from './useAgentTimeline';
import { useLocalAgentDocumentStatus } from './useLocalAgentDocumentStatus';
import { useAgentUserRequests } from './useAgentUserRequests';
import { UPLOADABLE_EXTENSIONS } from '@/features/agent/application/pickAgentAttachmentFiles';

export interface UseAgentChatInput {
  readonly documentId: string;
  /** A draft has no session until its first message pins a model. */
  readonly sessionId: string | null;
  readonly draftModelId: string | null;
  readonly initialDraft?: string;
  readonly initialError?: string | null;
  onSessionCreated?(sessionId: string): void;
  onOpenSession(sessionId: string): void;
  onNewChat(modelId: string | null): void;
}

export interface AgentChatCoreValue {
  readonly state: AgentChatState;
  readonly actions: Omit<AgentChatActions, 'zoomToFrame'>;
  readonly meta: AgentChatMeta;
}

/** The conversation, composer and actions for an existing session or a draft. */
export function useAgentChatCore(input: UseAgentChatInput): AgentChatCoreValue {
  const service = useAgentSessionService();
  const workspace = useOptionalWorkspaceDoc();
  const documentSync = useDocumentSync();
  const queryCache = useAgentQueryCache();
  const modelsQuery = useAgentModels();
  const catalogQuery = useAgentCatalog();
  const sessionsQuery = useAgentSessions(input.documentId);
  // Showing the panel is what mirrors a local document into the on-device agent.
  const onDeviceStatus = useLocalAgentDocumentStatus(input.documentId);
  const attachmentsAvailable =
    service.attachmentsAvailable?.(input.documentId) ?? true;
  const snapshot = useAgentTimeline(input.sessionId, input.documentId);
  const replaying = useAgentTimelineReplaying(input.sessionId);
  const captureEditorContext = useAgentEditorContext();
  const graph = useSceneGraph();
  const { setSelection } = useSelectionActions();
  const documentKey = useAgentDocumentKey(input.documentId);
  const composer = service.drafts.get(
    documentKey,
    input.sessionId,
    input.initialDraft,
  );
  const pickerScope = useMemo(
    () => ({ service, documentKey, composer }),
    [service, documentKey, composer],
  );
  const pickerLifetime = useRef<{
    scope: typeof pickerScope;
    active: boolean;
  } | null>(null);
  // A native picker belongs to the committed draft that opened it, including across account changes.
  useLayoutEffect(() => {
    const lifetime = { scope: pickerScope, active: true };
    pickerLifetime.current = lifetime;
    return () => {
      lifetime.active = false;
    };
  }, [pickerScope]);
  const { text: draft, attachments } = useStore(composer.store);
  const setDraft = composer.setText;
  const replaceAttachments = composer.setAttachments;
  const readAttachments = () => composer.store.getState().attachments;
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const stopDraftRequested = useRef(false);
  // Recall belongs to the conversation it walks; another chat starts afresh.
  const recall = useRef<{
    sessionId: string | null;
    position: AgentPromptHistoryPosition | null;
  }>({ sessionId: input.sessionId, position: null });
  const [submissionError, setSubmissionError] = useState<string | null>(
    input.initialError ?? null,
  );

  const catalog = modelsQuery.data;
  const models = catalog?.models ?? [];
  const diagnostics = catalog?.diagnostics ?? [];
  const catalogStatus: AgentModelCatalogStatus =
    modelCatalogStatus(modelsQuery);
  const available = modelPickerChoices(models);
  const session =
    sessionsQuery.data?.find(
      (candidate) => candidate.sessionId === input.sessionId,
    ) ?? null;
  const [modelSelection, setModelSelection] = useState<{
    scope: typeof pickerScope;
    from: string;
    id: string;
  } | null>(null);
  const savedModelId =
    session?.model.id ??
    (input.sessionId === null
      ? undefined
      : queryCache.openedSessionModel(input.documentId, input.sessionId)) ??
    (input.draftModelId !== null &&
    available.some((model) => model.id === input.draftModelId)
      ? input.draftModelId
      : (available[0]?.id ?? ''));
  const selectedModelId =
    modelSelection?.scope === pickerScope &&
    modelSelection.from === savedModelId &&
    available.some((model) => model.id === modelSelection.id)
      ? modelSelection.id
      : savedModelId;
  const modelChanged = selectedModelId !== savedModelId;
  const executionLocation =
    session?.model.executionLocation ??
    models.find((model) => model.id === savedModelId)?.executionLocation;
  const onDevice =
    input.sessionId === null
      ? service.listsOnDeviceSessions?.(input.documentId) === true
      : service.isOnDeviceSession?.(input.sessionId) === true;
  const userRequests = useAgentUserRequests(onDevice ? input.sessionId : null);
  const activeTurn = activeAgentTurn(snapshot.timeline);
  const paused = activeTurn?.phase === 'paused';
  const activeTurnId = activeTurn?.turnId ?? snapshot.pending.at(-1)?.turnId;
  const stopping = useSyncExternalStore(
    service.subscribeStatus,
    () => activeTurnId !== undefined && service.isStopping(activeTurnId),
  );
  // Stop and Send answer at once; the server's own events replace them later.
  const stopAtMs = useSyncExternalStore(service.subscribeStatus, () =>
    activeTurnId === undefined
      ? undefined
      : service.stopIntent?.(activeTurnId)?.requestedAtMs,
  );
  const stopAction = useSyncExternalStore(service.subscribeStatus, () =>
    activeTurnId === undefined
      ? undefined
      : service.stopIntent?.(activeTurnId)?.action,
  );
  const sentMessage = useSyncExternalStore(service.subscribeStatus, () =>
    input.sessionId === null
      ? undefined
      : service.getOutgoing?.(input.sessionId),
  );
  const [draftMessage, setDraftMessage] = useState<{
    text: string;
    attachmentCount: number;
    stopped?: boolean;
  } | null>(null);
  const stopped = stopping && !paused && stopAtMs !== undefined;
  const outgoing =
    input.sessionId === null
      ? draftMessage && {
          key: 'outgoing:draft',
          text: draftMessage.text,
          attachmentCount: draftMessage.attachmentCount,
          steering: false,
          ...(draftMessage.stopped ? { stopped: true } : {}),
        }
      : sentMessage && !isAgentOutgoingDelivered(sentMessage, snapshot.timeline)
        ? {
            key: `outgoing:${sentMessage.localId}`,
            text: sentMessage.text,
            attachmentCount: sentMessage.attachmentCount,
            steering:
              !sentMessage.startsTurn &&
              activeTurn !== null &&
              !paused &&
              !stopped &&
              (sentMessage.turnId === undefined ||
                sentMessage.turnId === activeTurn.turnId),
            ...(sentMessage.stopped ? { stopped: true } : {}),
          }
        : undefined;
  const savedModel = models.find((model) => model.id === savedModelId);
  const adapterId = savedModel && deviceAdapterOf(savedModel);
  const agentId = adapterId ? agentIdOfDeviceAdapter(adapterId) : undefined;
  const agentEntry = catalogQuery.data?.agents.find(
    (entry) => entry.id === agentId,
  );
  const sessionAgent =
    adapterId && savedModel?.executionLocation === 'device'
      ? {
          signIn: deviceAgentSignIn(
            models.filter((model) => deviceAdapterOf(model) === adapterId),
            agentEntry,
          ),
          // The picker's name for the agent: a native one is named before the catalog lists it.
          ...(agentId
            ? { displayName: providerName(agentId, agentEntry) }
            : {}),
        }
      : undefined;
  const turns = buildAgentChatView({
    ...snapshot,
    pendingRequests: userRequests.pending,
    ...(sessionAgent ? { sessionAgent } : {}),
    ...(outgoing ? { outgoing } : {}),
    ...(stopped && activeTurnId !== undefined
      ? {
          stopped: {
            turnId: activeTurnId,
            phase:
              stopAction === 'pauseTurn'
                ? ('paused' as const)
                : ('cancelled' as const),
            atMs: stopAtMs,
          },
        }
      : {}),
  });
  const latest = turns.at(-1) ?? null;
  const deviceConnection = useSyncExternalStore(service.subscribeStatus, () =>
    service.getConnectionStatus(input.sessionId, input.documentId),
  );
  const connectionLost =
    snapshot.connection === 'lost' || deviceConnection === 'lost';
  const running =
    (activeTurn !== null && !paused && !stopped) || (latest?.pending ?? false);
  // A turn runs, stops or a message is on its way: Resume waits for it. The model picker never
  // does: a pick is held here and goes out with the next message sent.
  const busy = running || stopping || sending;
  // Send now: the head of the running turn's queue, or a steering message still on its way.
  const queuedHead = activeTurn?.pendingMessages?.[0];
  const sendNowAvailable =
    session?.model.canSendNow === true &&
    activeTurn?.phase === 'running' &&
    !stopped &&
    !stopping;
  const canSendNow =
    sendNowAvailable &&
    (queuedHead !== undefined || outgoing?.steering === true);
  const retryableTurnId =
    !running &&
    !sending &&
    latest !== null &&
    (latest.phase === 'failed' || latest.phase === 'cancelled') &&
    latest.userText !== null
      ? latest.turnId
      : null;

  const editorContext = (text: string): AgentEditorContext => {
    const current = captureEditorContext();
    const references = splitCanvasReferences(text).filter(
      (part) => typeof part !== 'string',
    );
    const referencedIds = new Set(
      references.flatMap((part) =>
        part.source && part.source.documentId !== input.documentId
          ? []
          : part.nodeIds,
      ),
    );
    return {
      ...current,
      selectedIds: [
        ...(references.length ? referencedIds : current.selectedIds),
      ].slice(0, AGENT_MAX_SELECTED_IDS),
    };
  };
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
    context: AgentEditorContext = editorContext(text),
    delivery?: 'now',
  ): Promise<boolean> => {
    const trimmed = text.trim();
    if (trimmed.length === 0 || sendingRef.current || (paused && stopping))
      return false;
    sendingRef.current = true;
    setSending(true);
    setSubmissionError(null);
    try {
      if (input.sessionId === null) {
        const model = available.find(
          (candidate) => candidate.id === selectedModelId,
        );
        if (!model) throw new Error('AI_EXECUTION_UNAVAILABLE');
        // A new chat has no session to hold the message yet; show it here.
        stopDraftRequested.current = false;
        setDraftMessage({
          text: trimmed,
          attachmentCount: selectedAttachments.length,
        });
        const launch = captureAgentChatLaunch(service, input.documentId);
        await documentSync?.waitForReady(input.documentId);
        if (stopDraftRequested.current) return false;
        const started = await startAgentChat(
          service,
          {
            documentId: input.documentId,
            model,
            text: trimmed,
            editorContext: context,
            ...(input.onSessionCreated && {
              onSessionCreated: input.onSessionCreated,
            }),
            ...(selectedAttachments.length
              ? { attachments: selectedAttachments }
              : {}),
          },
          launch,
        );
        if (stopDraftRequested.current) {
          void service
            .cancelTurn(started.turnId)
            .catch((error: unknown) =>
              setSubmissionError(agentFailureMessage(error)),
            );
        }
        queryCache.rememberOpenedSessionModel(
          input.documentId,
          started.sessionId,
          model.id,
        );
        composer.moveSubmittedReferencesTo(
          service.drafts.get(documentKey, started.sessionId)
            .canvasReferenceState,
        );
        refreshSessions();
        input.onOpenSession(started.sessionId);
      } else {
        // While a turn runs, a steering message keeps that turn's model and the pick goes
        // with the next message; a queued one starts its own turn on the pick. A message for
        // another agent always queues. The composer asks for no other delivery yet.
        const queued =
          running &&
          agentMessageDelivery({
            switchesAgent:
              modelChanged &&
              modelSwitchNeedsHandoff(savedModelId, selectedModelId),
          }) === 'queue';
        const switching = modelChanged && (!running || queued);
        const model = switching
          ? available.find((option) => option.id === selectedModelId)
          : undefined;
        if (switching && !model) throw new Error('AI_EXECUTION_UNAVAILABLE');
        await service.sendMessage({
          documentId: input.documentId,
          sessionId: input.sessionId,
          text: trimmed,
          ...(model ? { model } : {}),
          ...(paused && activeTurn
            ? { replacePausedTurnId: activeTurn.turnId }
            : {}),
          ...(queued
            ? { delivery: 'queue' as const }
            : delivery && sendNowAvailable
              ? { delivery }
              : {}),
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
      setDraftMessage(null);
    }
  };

  const allowedModelIds =
    input.sessionId !== null && executionLocation
      ? models
          .filter((model) => model.executionLocation === executionLocation)
          .map((model) => model.id)
      : undefined;
  const modelNeedsAction = useModelPickerView({
    models,
    diagnostics,
    allowedModelIds,
    value: selectedModelId,
    status: catalogStatus,
  }).needsAction;

  const notices: AiNotice[] = [
    ...composerNotices({
      catalog: { status: catalogStatus, models, diagnostics },
      ...(session ? { selectedModel: { models, id: session.model.id } } : {}),
      submissionFailure: submissionError,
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
      modelCatalogStatus: catalogStatus,
      selectedModelId,
      busy,
      modelNeedsAction,
      ...(allowedModelIds ? { allowedModelIds } : {}),
      running,
      paused,
      connectionLost,
      sending,
      canSendNow,
      draft,
      attachments,
      attachmentsAvailable,
      notices,
      title: session?.title ?? null,
      loading: replaying,
    },
    actions: {
      answerRequest: userRequests.answer,
      setDraft,
      recallPrompt(direction, caret) {
        if (recall.current.sessionId !== input.sessionId)
          recall.current = { sessionId: input.sessionId, position: null };
        // A composer holding files is not empty; recall brings back text only.
        if (attachments.length > 0) return false;
        const recalled = recall.current.position?.recalled === draft;
        if (
          recalled &&
          draft !== '' &&
          !(direction === 'backward' ? caret.onFirstLine : caret.onLastLine)
        )
          return false;
        const step = stepAgentPromptHistory({
          direction,
          entries: agentPromptHistory(turns),
          position: recall.current.position,
          currentPrompt: draft,
        });
        if (!step) return false;
        recall.current = {
          sessionId: input.sessionId,
          position: step.position,
        };
        setDraft(step.prompt);
        return true;
      },
      async send(text, delivery) {
        const sentAttachments = attachments;
        // The composer empties now; a refused message comes back into it.
        const submission = composer.beginSubmission(text, sentAttachments);
        const accepted = await deliver(
          agentMessageText(text, sentAttachments, (reference) =>
            readCanvasReferenceLabel(workspace, reference),
          ),
          sentAttachments,
          undefined,
          undefined,
          undefined,
          undefined,
          delivery,
        );
        if (accepted) submission.commit();
        else submission.rollback();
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
        const lifetime = pickerLifetime.current;
        if (!lifetime?.active || lifetime.scope !== pickerScope) return;
        try {
          const files = await pickFilesWithFeedback({
            selection: 'multiple',
            ...(getClientHost().files.exposesLocalFileReferences
              ? { kind: 'file-or-directory' as const }
              : {
                  filters: [
                    {
                      label: 'Images and text files',
                      extensions: [...UPLOADABLE_EXTENSIONS],
                    },
                  ],
                }),
          });
          if (files && lifetime.active) {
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
      sendNow() {
        if (!canSendNow || input.sessionId === null || !service.sendNow) return;
        void service
          .sendNow({
            sessionId: input.sessionId,
            ...(activeTurn && queuedHead
              ? { turnId: activeTurn.turnId, messageId: queuedHead.messageId }
              : {}),
          })
          .catch((error: unknown) =>
            setSubmissionError(agentFailureMessage(error)),
          );
      },
      stop() {
        // Stop is for the live turn while a model switch waits behind it; once that turn
        // ends, the waiting message starts the next one.
        const waitingSwitch =
          sentMessage?.startsTurn === true && activeTurn !== null && !paused;
        if (outgoing && !outgoing.steering && !waitingSwitch) {
          if (outgoing.stopped) return;
          if (input.sessionId === null) {
            stopDraftRequested.current = true;
            setDraftMessage((message) =>
              message ? { ...message, stopped: true } : null,
            );
          } else {
            service.cancelOutgoing?.(input.sessionId);
          }
          return;
        }
        if (!activeTurnId || stopping || paused) return;
        const canPause =
          session?.model.canPauseTurn || service.canPauseTurn?.(activeTurnId);
        const stop =
          canPause && service.pauseTurn
            ? service.pauseTurn(activeTurnId)
            : service.cancelTurn(activeTurnId);
        void stop.catch((error: unknown) =>
          setSubmissionError(agentFailureMessage(error)),
        );
      },
      resume() {
        if (activeTurn?.phase !== 'paused' || stopping || sendingRef.current)
          return;
        if (modelChanged) {
          const continuation =
            'Continue the interrupted task from where you left off.';
          const original = activeTurn.userText ?? '';
          const prompt = original
            ? `${continuation}\n\nOriginal request:\n${original}`
            : continuation;
          const text = hasAtMostCodePoints(prompt, AGENT_MESSAGE_MAX_CHARS)
            ? prompt
            : original;
          void deliver(
            text,
            [],
            activeTurn.attachmentIds,
            activeTurn.localFiles,
            activeTurn.fileMentions,
            activeTurn.editorContext ?? editorContext(text),
          );
          return;
        }
        if (!service.resumeTurn) return;
        sendingRef.current = true;
        setSending(true);
        setSubmissionError(null);
        void service
          .resumeTurn(activeTurn.turnId)
          .catch((error: unknown) =>
            setSubmissionError(agentFailureMessage(error)),
          )
          .finally(() => {
            sendingRef.current = false;
            setSending(false);
          });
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
        if (modelId === selectedModelId) return;
        const target = available.find((model) => model.id === modelId);
        if (!target) return;
        if (
          input.sessionId !== null &&
          target.executionLocation !== executionLocation
        )
          return;
        if (input.sessionId === null) {
          input.onNewChat(modelId);
          return;
        }
        setModelSelection({
          scope: pickerScope,
          from: savedModelId,
          id: modelId,
        });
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
    meta: {
      canvasReferenceState: composer.canvasReferenceState,
      sessionId: input.sessionId,
      sessionModelId: savedModelId,
      hasConversationHistory: turns.length > 0 || session?.lastTurn != null,
      retryableTurnId,
    },
  };
}
