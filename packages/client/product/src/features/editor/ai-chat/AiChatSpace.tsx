import { useRef, useState } from 'react';
import type {
  AgentModelSummary,
  AgentTranscriptItem,
} from '@repo/api-contracts';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ArrowLeft } from '@repo/ui-kit/icons';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { LiveAgentRunState } from '@/features/ai-agent/agentRunState';
import { isAgentNodeTerminal } from '@/features/ai-agent/agentRunProjection';
import { AiChatInput } from '@/features/editor/ui/ai';
import { LiveDraftStatus, type LiveDraftStateV1 } from '@/features/live-draft';
import { AiChatTranscript } from './AiChatTranscript';
import { ActiveAgentList } from './ActiveAgentList';
import type { PendingAgentMessage } from './useAiChatTasks';

export interface AiChatSpaceProps {
  task: AiTask;
  readonly pendingMessages?: readonly PendingAgentMessage[];
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onSendMessage(content: string): Promise<boolean> | boolean;
  readonly agentRun?:
    | Readonly<{
        state: LiveAgentRunState;
        reset(): void;
        stop?(nodeId: string): boolean | Promise<boolean>;
      }>
    | undefined;
  /**
   * The canvas projection owned by the editor shell. Prompt submission is deliberately absent: the
   * durable Conversation owner starts this workflow only after it has persisted the accepted turn.
   * The run still outlives this task-keyed panel and remains visible while the user inspects canvas.
   */
  readonly draft?: Readonly<{
    state: LiveDraftStateV1;
    finish(): void;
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
  agentRun,
  draft,
}: AiChatSpaceProps) {
  const [value, setValue] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [submissionKind, setSubmissionKind] = useState<
    'initial' | 'active' | null
  >(null);
  const nextSubmissionId = useRef(0);
  const activeSubmissionId = useRef<number | null>(null);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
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
  const activeChildren = selectedNode
    ? Object.values(projection?.nodes ?? {}).filter(
        (node) =>
          node.parentId === selectedNode.id &&
          !isAgentNodeTerminal(node.status),
      )
    : [];
  const runStarted = agentRun?.state.kind === 'running';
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
    task.messages.length > 0 ||
    submissionDisabled;
  const localMessageItems: readonly AgentTranscriptItem[] = task.messages.map(
    (message) => ({
      kind: 'message',
      id: message.id,
      role: message.role,
      content: message.content,
    }),
  );
  const transcriptItems = [
    ...(selectedNode && selectedNode.id === projection?.rootNodeId
      ? overlayNativeTranscript(
          localMessageItems,
          selectedNode.transcript,
          task.messages,
          selectedNode.transcriptTurnIdByItemId,
        )
      : (selectedNode?.transcript ?? localMessageItems)),
    ...(childSelected
      ? []
      : pendingMessages.map(
          (message): AgentTranscriptItem => ({ kind: 'message', ...message }),
        )),
  ];

  const handleSubmit = async (content: string) => {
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
    <div className='relative flex h-full min-h-0 flex-col bg-app-surface'>
      <AiChatTranscript
        items={transcriptItems}
        notices={task.conversationNotices}
        nodeLabel={(nodeId) => projection?.nodes[nodeId]?.label ?? 'Agent'}
        onOpenNode={setSelectedNodeId}
        endRef={bottomRef}
      />
      <div className='shrink-0 px-3 pb-3 pt-2'>
        {selectedNode ? (
          <div className='mb-2 flex items-center justify-between gap-2'>
            {parentNode ? (
              <button
                type='button'
                className='flex items-center gap-1 text-title text-foreground-secondary'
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
            ) : (
              <span />
            )}
            <button
              type='button'
              className='text-label text-foreground-secondary disabled:opacity-50'
              aria-label={`Stop ${selectedNode.label}`}
              disabled={
                agentRun?.state.kind !== 'running' ||
                isAgentNodeTerminal(selectedNode.status) ||
                !selectedNode.capabilities.targetedStop ||
                agentRun?.stop === undefined
              }
              onClick={() => agentRun?.stop?.(selectedNode.id)}
            >
              Stop
            </button>
          </div>
        ) : null}
        {draft ? (
          <div className='pb-2'>
            {draft.state.kind === 'drafting' ? (
              <p className='pb-2 text-title text-foreground-secondary'>
                Editing canvas
              </p>
            ) : null}
            <LiveDraftStatus
              state={draft.state}
              onFinish={draft.finish}
              onCancel={draft.cancel}
            />
          </div>
        ) : null}
        {projection && projection.diagnostics.length > 0 ? (
          <div
            role='status'
            aria-label='Agent diagnostics'
            className='mb-2 max-h-40 space-y-1 overflow-y-auto rounded-md bg-app-control-hover px-3 py-2 text-title text-foreground-secondary'
          >
            {projection.diagnostics.map((diagnostic, index) => (
              <p key={`${diagnostic.code}:${index}`}>{diagnostic.message}</p>
            ))}
          </div>
        ) : null}
        {agentRun?.state.kind === 'failed' ? (
          <div
            role='alert'
            className='mb-2 flex items-center justify-between gap-2 rounded-md bg-app-control-hover px-3 py-2 text-title text-foreground-secondary'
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
        <div className='pb-2'>
          <Select
            aria-label='AI model'
            value={task.selectedModel}
            onChange={onSelectModel}
            options={availableModels.map((model) => ({
              value: model.id,
              label: model.displayName,
            }))}
            disabled={modelSelectionDisabled}
            className='w-40'
          />
        </div>
        <AiChatInput
          id='editor-ai-chat-composer'
          value={value}
          onValueChange={setValue}
          onSubmit={handleSubmit}
          disabled={submissionDisabled || childSelected}
          autoFocus
        />
        <ActiveAgentList
          agents={activeChildren}
          onOpenNode={setSelectedNodeId}
        />
      </div>
    </div>
  );
}
