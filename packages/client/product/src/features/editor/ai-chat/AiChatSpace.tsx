import { DesignApprovalModeSelect } from '@/features/design-agent/ui/DesignApprovalModeSelect';
import { DesignAuthoringModeSelect } from '@/features/design-agent/ui/DesignAuthoringModeSelect';
import { DesignRunConversationReview } from '@/features/design-agent/ui/DesignRunConversationReview';
import { useDesignRunWorkspacePanel } from '@/features/design-agent/composition/DesignRunWorkspaceProvider';
import { useDesignRunConversationBinding } from '@/features/design-agent/runtime/designRunConversationOwnership';
import { useRef, useState, type SetStateAction } from 'react';
import type {
  AgentModelSummary,
  AgentTranscriptItem,
} from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import { AlertTriangle, ArrowLeft } from '@repo/ui-kit/icons';
import {
  availableAiTaskModels,
  type AiTask,
} from '@/features/ai-agent/domain/aiTask';
import type { LiveAgentRunState } from '@/features/ai-agent/agentRunState';
import { isAgentNodeTerminal } from '@/features/ai-agent/agentRunProjection';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { AiChatInput } from '@/features/editor/ui/ai';
import { getClientHost } from '@/platform';
import type { LocalFileReference } from '@/platform/ClientHost';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { AiChatTranscript } from './AiChatTranscript';
import { attachmentFromLocalFile, mergeAttachments } from './attachmentModel';
import type { PendingAgentMessage, AiChatDraft } from './useAiChatTasks';

import {
  mergeChatTranscript,
  designReviewAnchor,
  anchorConversationNotices,
} from './chatTimeline';

const DOUBLE_ESCAPE_WINDOW_MS = 700;

function containsViewportPosition(
  element: HTMLElement | null,
  position: Readonly<{ x: number; y: number }>,
): boolean {
  if (!element) return false;
  const bounds = element.getBoundingClientRect();
  return (
    position.x >= bounds.left &&
    position.x <= bounds.right &&
    position.y >= bounds.top &&
    position.y <= bounds.bottom
  );
}

function latestUserMessage(task: AiTask): string | undefined {
  for (let index = task.messages.length - 1; index >= 0; index -= 1) {
    const message = task.messages[index];
    if (message?.role === 'user' && message.content.trim()) {
      return message.content;
    }
  }
  return undefined;
}

export interface AiChatSpaceProps {
  task: AiTask;
  recoverySaveError?: string | null;
  onReviewPendingMessage?(messageId: string): void;
  composerDraft?: AiChatDraft;
  onDraftChange?(update: SetStateAction<AiChatDraft>): void;
  readonly pendingMessages?: readonly PendingAgentMessage[];
  availableModels: readonly AgentModelSummary[];
  agentAvailabilityDiagnostics?: readonly import('@repo/api-contracts').AgentAvailabilityDiagnostic[];
  onSelectModel(model: string): void;
  onProviderConnected?(): void;
  onSendMessage(content: string): Promise<boolean> | boolean;
  readonly agentRun?:
    | Readonly<{
        state: LiveAgentRunState;
        reset(): void;
        cancel?(): void;
        stop?(nodeId: string): boolean | Promise<boolean>;
      }>
    | undefined;
}

export function AiChatSpace({
  task,
  recoverySaveError,
  onReviewPendingMessage,
  composerDraft,
  onDraftChange,
  pendingMessages = [],
  availableModels,
  agentAvailabilityDiagnostics,
  onSelectModel,
  onProviderConnected,
  onSendMessage,
  agentRun,
}: AiChatSpaceProps) {
  const [localDraft, setLocalDraft] = useState<AiChatDraft>({
    text: '',
    attachments: [],
  });
  const { text: value, attachments } = composerDraft ?? localDraft;
  const unsupportedAttachments = attachments.length > 0;
  const updateDraft = onDraftChange ?? setLocalDraft;
  const setValue = (update: SetStateAction<string>) =>
    updateDraft((current) => ({
      ...current,
      text: typeof update === 'function' ? update(current.text) : update,
    }));
  const setAttachments = (update: SetStateAction<readonly AiAttachmentRef[]>) =>
    updateDraft((current) => ({
      ...current,
      attachmentNotice: undefined,
      attachments:
        typeof update === 'function' ? update(current.attachments) : update,
    }));
  const [dropActive, setDropActive] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [submissionKind, setSubmissionKind] = useState<
    'initial' | 'active' | null
  >(null);
  const nextSubmissionId = useRef(0);
  const activeSubmissionId = useRef<number | null>(null);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileHost = getClientHost().files;
  const canPickLocalFiles = fileHost.exposesLocalFileReferences === true;
  const projection =
    agentRun?.state.kind === 'running' ||
    agentRun?.state.kind === 'terminal' ||
    agentRun?.state.kind === 'failed'
      ? agentRun.state.projection
      : null;
  const rootNode = projection?.nodes[projection.rootNodeId];
  const designPanel = useDesignRunWorkspacePanel();
  const designBinding = useDesignRunConversationBinding(
    designPanel?.session ?? null,
  );
  // The durable design card is the progress surface for this conversation run.
  // Native coordinator metadata can arrive later or be absent on older hosts.
  const hasDesignProgress =
    designBinding !== null &&
    projection !== null &&
    designBinding.conversationId === task.id &&
    designBinding.rootRunId === projection.runId;
  const selectedNode =
    projection?.nodes[selectedNodeId ?? projection.rootNodeId] ?? rootNode;
  const parentNode = selectedNode?.parentId
    ? projection?.nodes[selectedNode.parentId]
    : undefined;
  const childSelected = selectedNode?.parentId != null;
  const runStarted = agentRun?.state.kind === 'running';
  const providerRunning = runStarted && agentRun?.cancel !== undefined;
  const stoppableRun = providerRunning;
  const stopRun = providerRunning ? agentRun.cancel : undefined;
  const stopRunRef = useRef(stopRun);
  const lastGlobalEscapeAtRef = useRef<number | null>(null);
  stopRunRef.current = stopRun;
  const selectedModelAvailable = availableModels.some(
    (model) =>
      model.id === task.selectedModel && model.availability === 'available',
  );
  const submissionDisabled =
    submissionKind === 'active' ||
    (submissionKind === 'initial' && !runStarted) ||
    (!runStarted && !selectedModelAvailable) ||
    (!runStarted && task.conversationCanSubmit === false);
  const modelSelectionDisabled =
    availableModels.length === 0 || runStarted || submissionKind !== null;
  const localMessageItems: readonly AgentTranscriptItem[] = task.messages.map(
    (message) => ({
      kind: 'message',
      id: message.id,
      role: message.role,
      content: message.content,
    }),
  );
  const selectedTranscriptItems =
    selectedNode && selectedNode.id === projection?.rootNodeId
      ? mergeChatTranscript(
          task.messages,
          selectedNode.transcript,
          selectedNode.transcriptTurnIdByItemId,
        )
      : (selectedNode?.transcript ?? localMessageItems);
  const declaredChildNodeIds = new Set(
    selectedTranscriptItems.flatMap((item) =>
      item.kind === 'delegation' ? item.childNodeIds : [],
    ),
  );
  const fallbackChildNodeIds = selectedNode
    ? Object.values(projection?.nodes ?? {})
        .filter(
          (node) =>
            node.parentId === selectedNode.id &&
            !isAgentNodeTerminal(node.status) &&
            !declaredChildNodeIds.has(node.id),
        )
        .map((node) => node.id)
    : [];
  const fallbackDelegationItem: AgentTranscriptItem | null =
    selectedNode && fallbackChildNodeIds.length > 0
      ? {
          kind: 'delegation',
          id: `${selectedNode.id}-active-children-fallback`,
          childNodeIds: fallbackChildNodeIds,
          label: 'Active agents',
          status: 'in-progress',
        }
      : null;
  const transcriptItems: readonly AgentTranscriptItem[] = [
    ...selectedTranscriptItems,
    ...(fallbackDelegationItem ? [fallbackDelegationItem] : []),
    ...(childSelected
      ? []
      : pendingMessages.map(
          (message): AgentTranscriptItem => ({ kind: 'message', ...message }),
        )),
  ];
  const visibleDiagnostics = projection
    ? projection.diagnostics.filter((diagnostic) => diagnostic.level !== 'info')
    : [];

  useMountEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key !== 'Escape') {
        lastGlobalEscapeAtRef.current = null;
        return;
      }
      if (event.repeat || stopRunRef.current === undefined) return;
      const now = Date.now();
      const lastEscapeAt = lastGlobalEscapeAtRef.current;
      if (
        lastEscapeAt !== null &&
        now - lastEscapeAt <= DOUBLE_ESCAPE_WINDOW_MS
      ) {
        lastGlobalEscapeAtRef.current = null;
        stopRunRef.current();
        return;
      }
      lastGlobalEscapeAtRef.current = now;
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const addLocalFiles = (files: readonly LocalFileReference[]) => {
    const selected = files.map(attachmentFromLocalFile);
    setAttachments((current) => mergeAttachments(current, selected));
  };

  useMountEffect(() => {
    if (!fileHost.subscribeLocalFileDrag) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void fileHost
      .subscribeLocalFileDrag((event) => {
        if (!active) return;
        if (event.type === 'leave') {
          setDropActive(false);
          return;
        }

        const inside = containsViewportPosition(
          panelRef.current,
          event.position,
        );
        if (event.type === 'drop') {
          setDropActive(false);
          if (inside) addLocalFiles(event.files);
          return;
        }

        setDropActive(inside);
      })
      .then(
        (stop) => {
          if (active) unsubscribe = stop;
          else stop();
        },
        () => undefined,
      );

    return () => {
      active = false;
      unsubscribe?.();
    };
  });

  const handleAddAttachments = async () => {
    if (!canPickLocalFiles) return;
    try {
      const files = await pickFilesWithFeedback({ selection: 'multiple' });
      if (!files) return;
      addLocalFiles(
        files.flatMap((file) =>
          file.localReference ? [file.localReference] : [],
        ),
      );
    } catch (error) {
      console.error('Attachment selection failed', error);
      // Closing or failing the native picker leaves the composer untouched.
    }
  };

  const handleRemoveAttachment = (attachmentId: string) => {
    setAttachments((current) =>
      current.filter((attachment) => attachment.id !== attachmentId),
    );
  };

  const handleSubmit = async (content: string) => {
    if (attachments.length > 0) return;
    const nextSubmissionKind = runStarted ? 'active' : 'initial';
    const submissionId = ++nextSubmissionId.current;
    activeSubmissionId.current = submissionId;
    setSubmissionKind(nextSubmissionKind);
    setSubmissionError(null);
    setValue('');
    let restoreSubmittedContent = false;
    let nextSubmissionError: string | null = null;
    try {
      const accepted = await onSendMessage(content);
      if (accepted === false) {
        restoreSubmittedContent = true;
        return;
      }
      setAttachments((current) => (current === attachments ? [] : current));
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView?.({ block: 'end' });
      });
    } catch (error) {
      restoreSubmittedContent = true;
      nextSubmissionError =
        error instanceof Error
          ? error.message
          : 'Conversation could not be saved';
    } finally {
      if (activeSubmissionId.current === submissionId) {
        activeSubmissionId.current = null;
        if (restoreSubmittedContent) {
          setValue((currentValue) =>
            currentValue.length === 0
              ? content
              : `${content}\n\n${currentValue}`,
          );
        }
        if (nextSubmissionError !== null) {
          setSubmissionError(nextSubmissionError);
        }
        setSubmissionKind(null);
      }
    }
  };

  return (
    <section
      ref={panelRef}
      aria-label='AI conversation'
      className='relative flex h-full min-h-0 flex-col bg-app-surface'
    >
      <AiChatTranscript
        items={transcriptItems}
        localMessages={task.messages}
        notices={[
          ...anchorConversationNotices(
            task.conversationNotices ?? [],
            transcriptItems,
            task.messages,
            selectedNode?.transcriptTurnIdByItemId ?? {},
          ),
          ...pendingMessages
            .filter((message) => message.delivery)
            .map((message) => ({
              id: `${message.id}-delivery`,
              afterMessageId: message.id,
              kind:
                message.delivery === 'failed' ||
                message.delivery === 'recovered'
                  ? ('failed' as const)
                  : ('pending' as const),
              message:
                message.delivery === 'failed' ||
                message.delivery === 'recovered'
                  ? (message.error ?? 'Message could not be sent')
                  : 'Queued — will send when the current turn finishes',
            })),
        ]}
        nodeLabel={(nodeId) => projection?.nodes[nodeId]?.label ?? 'Agent'}
        onOpenNode={setSelectedNodeId}
        onReviewPendingMessage={onReviewPendingMessage}
        recoverableMessageIds={pendingMessages
          .filter((message) => message.delivery === 'recovered')
          .map((message) => message.id)}
        nodes={projection?.nodes}
        onStopNode={runStarted ? agentRun?.stop : undefined}
        completed={
          childSelected
            ? selectedNode?.status === 'completed'
            : agentRun?.state.kind === 'terminal' &&
              agentRun.state.outcome === 'completed'
        }
        runTiming={
          agentRun?.state.kind === 'running' && agentRun.state.timing
            ? { timing: agentRun.state.timing, status: 'working' }
            : agentRun?.state.kind === 'terminal' && agentRun.state.timing
              ? {
                  timing: agentRun.state.timing,
                  status:
                    agentRun.state.outcome === 'completed'
                      ? 'completed'
                      : 'stopped',
                }
              : agentRun?.state.kind === 'failed' && agentRun.state.timing
                ? { timing: agentRun.state.timing, status: 'stopped' }
                : undefined
        }
        reviewBeforeItemId={designReviewAnchor(
          transcriptItems,
          task.messages,
          hasDesignProgress ? rootNode : undefined,
          designBinding?.startedAt,
        )}
        review={
          !childSelected && designBinding?.conversationId === task.id ? (
            <DesignRunConversationReview conversationId={task.id} />
          ) : null
        }
        hideAgentActivity={!childSelected && hasDesignProgress}
        endRef={bottomRef}
      />
      <div className='shrink-0 px-3 pb-3 pt-3'>
        {parentNode ? (
          <div className='mb-2'>
            <button
              type='button'
              className='flex items-center gap-1 text-label text-foreground-secondary'
              aria-label={`Back to ${parentNode.label}`}
              onClick={() =>
                setSelectedNodeId(
                  parentNode.id === projection?.rootNodeId
                    ? null
                    : parentNode.id,
                )
              }
            >
              <ArrowLeft aria-hidden='true' size={14} />
              {parentNode.label}
            </button>
          </div>
        ) : null}
        {visibleDiagnostics.length > 0 ? (
          <div
            role='status'
            aria-label='Agent diagnostics'
            className='mb-3 space-y-2 px-2 text-label leading-5 text-app-label-muted'
          >
            {visibleDiagnostics.map((diagnostic, index) => (
              <p
                key={`${diagnostic.level}:${diagnostic.code}:${index}`}
                className='flex items-start gap-2'
              >
                <AlertTriangle
                  aria-hidden='true'
                  size={13}
                  className={
                    diagnostic.level === 'error'
                      ? 'mt-0.5 shrink-0 text-danger'
                      : 'mt-0.5 shrink-0'
                  }
                />
                <span>{diagnostic.message}</span>
              </p>
            ))}
          </div>
        ) : null}
        {agentRun?.state.kind === 'failed' ? (
          <div
            role='alert'
            className='mb-3 flex items-start justify-between gap-3 px-2 text-label leading-5 text-app-label-muted'
          >
            <span>{agentRun.state.message}</span>
            <button
              type='button'
              className='text-foreground underline'
              onClick={agentRun.reset}
            >
              Try again
            </button>
          </div>
        ) : null}
        {submissionError ? (
          <p role='alert' className='pb-3 text-label leading-5 text-danger'>
            {submissionError}
          </p>
        ) : null}
        {recoverySaveError ? (
          <p role='alert' className='pb-3 text-label leading-5 text-danger'>
            {recoverySaveError}
          </p>
        ) : null}
        {composerDraft?.attachmentNotice ? (
          <p
            role='status'
            className='pb-3 text-label leading-5 text-foreground-muted'
          >
            {composerDraft.attachmentNotice}
          </p>
        ) : null}
        {unsupportedAttachments ? (
          <p
            id='editor-ai-chat-attachment-notice'
            role='status'
            className='pb-3 text-label leading-5 text-foreground-muted'
          >
            Attachments cannot be sent in this chat yet. Remove them to send
            your message.
          </p>
        ) : null}
        <AiChatInput
          id='editor-ai-chat-composer'
          attachmentActions={
            <div className='flex items-center gap-1'>
              <DesignAuthoringModeSelect />
              <DesignApprovalModeSelect />
            </div>
          }
          value={value}
          previousValue={latestUserMessage(task)}
          onValueChange={setValue}
          onSubmit={handleSubmit}
          action={stoppableRun ? 'stop' : 'send'}
          onStop={stopRun}
          actionLeading={
            <div className='flex min-w-0 items-center gap-1'>
              <AiModelSelect
                prepareProvider={getClientHost().localAi?.prepareProvider}
                connectProvider={getClientHost().localAi?.connectProvider}
                onProviderConnected={onProviderConnected}
                value={task.selectedModel}
                onChange={onSelectModel}
                models={availableModels}
                allowedModelIds={availableAiTaskModels(
                  task,
                  availableModels,
                ).map((model) => model.id)}
                diagnostics={agentAvailabilityDiagnostics}
                disabled={modelSelectionDisabled}
              />
            </div>
          }
          cancelOnDoubleEscape={stoppableRun}
          inputDisabled={childSelected}
          submitDisabled={
            submissionDisabled || childSelected || unsupportedAttachments
          }
          descriptionId={
            unsupportedAttachments
              ? 'editor-ai-chat-attachment-notice'
              : undefined
          }
          attachments={attachments}
          onAddAttachments={
            canPickLocalFiles ? handleAddAttachments : undefined
          }
          onRemoveAttachment={handleRemoveAttachment}
          autoFocus
        />
      </div>
      {dropActive ? (
        <div
          role='status'
          aria-label='Drop files to attach'
          className='pointer-events-none absolute inset-2 z-[70] flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--app-ink)] bg-[var(--app-surface-bg)]'
        >
          <span className='rounded-[12px] bg-app-inverted px-4 py-2 text-title font-medium text-app-inverted-foreground'>
            Drop files to attach
          </span>
        </div>
      ) : null}
    </section>
  );
}
