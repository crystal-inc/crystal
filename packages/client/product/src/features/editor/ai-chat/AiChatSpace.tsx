import { DesignRunConversationReview } from '@/features/design-agent/ui/DesignRunConversationReview';
import { useRef, useState } from 'react';
import type {
  AgentModelSummary,
  AgentTranscriptItem,
} from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { Select } from '@repo/ui-kit/inputs/Select';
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
import type { PendingAgentMessage } from './useAiChatTasks';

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
  readonly pendingMessages?: readonly PendingAgentMessage[];
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onSendMessage(content: string): Promise<boolean> | boolean;
  onRecordLocalPrompt?(
    content: string,
    attachments: readonly AiAttachmentRef[],
  ): void;
  readonly agentRun?:
    | Readonly<{
        state: LiveAgentRunState;
        reset(): void;
        cancel?(): void;
        stop?(nodeId: string): boolean | Promise<boolean>;
      }>
    | undefined;
  readonly demo?: Readonly<{
    running: boolean;
    start(onAccepted: () => void): boolean;
    cancel(): void;
  }>;
}

function overlayNativeTranscript(
  localItems: readonly AgentTranscriptItem[],
  streamedItems: readonly AgentTranscriptItem[],
  durableMessages: AiTask['messages'],
  streamedTurnIdByItemId: Readonly<Record<string, string>>,
): readonly AgentTranscriptItem[] {
  const durableRolesByTurnId = new Map<string, Set<'user' | 'assistant'>>();
  for (const message of durableMessages) {
    const roles =
      durableRolesByTurnId.get(message.turnId) ??
      new Set<'user' | 'assistant'>();
    roles.add(message.role);
    durableRolesByTurnId.set(message.turnId, roles);
  }
  return [
    ...localItems,
    ...streamedItems.filter((item) => {
      if (item.kind !== 'message') return true;
      const turnId = streamedTurnIdByItemId[item.id];
      return (
        turnId === undefined ||
        !durableRolesByTurnId.get(turnId)?.has(item.role)
      );
    }),
  ];
}

export function AiChatSpace({
  task,
  pendingMessages = [],
  availableModels,
  onSelectModel,
  onSendMessage,
  onRecordLocalPrompt,
  agentRun,
  demo,
}: AiChatSpaceProps) {
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
    [],
  );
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
  const selectedNode =
    projection?.nodes[selectedNodeId ?? projection.rootNodeId] ?? rootNode;
  const parentNode = selectedNode?.parentId
    ? projection?.nodes[selectedNode.parentId]
    : undefined;
  const childSelected = selectedNode?.parentId != null;
  const runStarted = agentRun?.state.kind === 'running';
  const demoRunning = demo?.running === true;
  const providerRunning = runStarted && agentRun?.cancel !== undefined;
  const stoppableRun = demoRunning || providerRunning;
  const stopRun = providerRunning ? agentRun.cancel : demo?.cancel;
  const stopRunRef = useRef(stopRun);
  const lastGlobalEscapeAtRef = useRef<number | null>(null);
  stopRunRef.current = stopRun;
  const activeRootCanDirectInput =
    runStarted && rootNode?.capabilities.directInput === true;
  const submissionDisabled =
    submissionKind === 'active' ||
    (submissionKind === 'initial' && !activeRootCanDirectInput) ||
    (runStarted
      ? !activeRootCanDirectInput
      : task.conversationCanSubmit === false);
  const modelSelectionDisabled =
    availableModels.length === 0 ||
    runStarted ||
    submissionKind !== null ||
    demoRunning;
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
      ? overlayNativeTranscript(
          localMessageItems,
          selectedNode.transcript,
          task.messages,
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
          label: 'Active subagents',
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
    if (content.trim() === '/ai-flow') {
      if (!demo || !onRecordLocalPrompt) return;
      const accepted = demo.start(() =>
        onRecordLocalPrompt(content, attachments),
      );
      if (!accepted) return;
      setValue('');
      setAttachments([]);
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView?.({ block: 'end' });
      });
      return;
    }

    const nextSubmissionKind = activeRootCanDirectInput ? 'active' : 'initial';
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
      setAttachments([]);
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
            currentValue.length === 0 ? content : currentValue,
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
        notices={task.conversationNotices}
        nodeLabel={(nodeId) => projection?.nodes[nodeId]?.label ?? 'Agent'}
        onOpenNode={setSelectedNodeId}
        nodes={projection?.nodes}
        onStopNode={runStarted ? agentRun?.stop : undefined}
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
        review={!childSelected ? <DesignRunConversationReview /> : null}
        endRef={bottomRef}
      />
      <div className='shrink-0 px-3 pb-3 pt-2'>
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
            className='mb-2 space-y-1 px-1 text-section-label leading-5 text-foreground-muted'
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
            className='mb-2 flex items-start justify-between gap-3 px-1 text-section-label leading-5 text-foreground-muted'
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
          <p role='alert' className='pb-2 text-section-label text-danger'>
            {submissionError}
          </p>
        ) : null}
        <AiChatInput
          id='editor-ai-chat-composer'
          value={value}
          previousValue={latestUserMessage(task)}
          onValueChange={setValue}
          onSubmit={handleSubmit}
          action={stoppableRun ? 'stop' : 'send'}
          onStop={stopRun}
          actionLeading={
            <div className='flex min-w-0 items-center gap-1'>
              <span className='text-section-label text-foreground-secondary'>
                Model
              </span>
              <Select
                aria-label='AI model'
                value={task.selectedModel}
                onChange={onSelectModel}
                options={availableAiTaskModels(task, availableModels).map(
                  (model) => ({
                    value: model.id,
                    label: model.displayName,
                  }),
                )}
                disabled={modelSelectionDisabled}
                appearance='plain'
                className='max-w-40'
              />
            </div>
          }
          cancelOnDoubleEscape={stoppableRun}
          inputDisabled={submissionDisabled || childSelected}
          submitDisabled={submissionDisabled || childSelected}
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
          className='pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--app-ink)] bg-[var(--app-surface-bg)]'
        >
          <span className='rounded-full bg-app-inverted px-4 py-2 text-title font-medium text-app-inverted-foreground'>
            Drop files to attach
          </span>
        </div>
      ) : null}
    </section>
  );
}
