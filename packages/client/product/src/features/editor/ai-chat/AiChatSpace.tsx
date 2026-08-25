import { useRef, useState } from 'react';
import type { AgentModelSummary, AgentTranscriptItem } from '@repo/api-contracts';
import { Select } from '@repo/ui-kit/inputs/Select';
import { ArrowLeft } from '@repo/ui-kit/icons';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { LiveAgentRunState } from '@/features/ai-agent/agentRunState';
import { isAgentNodeTerminal } from '@/features/ai-agent/agentRunProjection';
import { AiChatInput } from '@/features/editor/ui/ai';
import { LiveDraftStatus, type LiveDraftStateV1 } from '@/features/live-draft';
import { AiChatTranscript } from './AiChatTranscript';
import { ActiveAgentList } from './ActiveAgentList';

export interface AiChatSpaceProps {
  task: AiTask;
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onPersistDraftPrompt(content: string): Promise<boolean> | boolean;
  onSubmitConversationPrompt(content: string): Promise<boolean> | boolean;
  readonly agentRun?: Readonly<{
    state: LiveAgentRunState;
    reset(): void;
    stop?(nodeId: string): boolean | Promise<boolean>;
  }> | undefined;
  /**
   * The live draft, when this build can run one. Absent means the panel is chat only — the draft
   * route answers 403 outside development, so a production surface that offered generation would be
   * promising something that cannot happen.
   *
   * Passed in rather than started here: the run must outlive both this component (which is keyed by
   * task id, so switching tasks remounts it) and the panel being closed. A draft projects onto the
   * CANVAS, so it has to keep going while the user looks at their document.
   */
  readonly draft?: Readonly<{
    state: LiveDraftStateV1;
    /** Pure availability preflight; it never starts provider work. */
    canStart: boolean;
    start(prompt: string, model: string): boolean;
    finish(): void;
    cancel(): void;
  }>;
}

function mergeMissingLocalMessages(
  localItems: readonly AgentTranscriptItem[],
  streamedItems: readonly AgentTranscriptItem[],
): readonly AgentTranscriptItem[] {
  const streamedMessageCounts = new Map<string, number>();
  for (const streamedItem of streamedItems) {
    if (streamedItem.kind !== 'message') continue;
    const key = JSON.stringify([streamedItem.role, streamedItem.content]);
    streamedMessageCounts.set(key, (streamedMessageCounts.get(key) ?? 0) + 1);
  }
  const missing = localItems.filter((localItem) => {
    if (localItem.kind !== 'message') return false;
    const key = JSON.stringify([localItem.role, localItem.content]);
    const available = streamedMessageCounts.get(key) ?? 0;
    if (available === 0) return true;
    if (available === 1) streamedMessageCounts.delete(key);
    else streamedMessageCounts.set(key, available - 1);
    return false;
  });
  return [...missing, ...streamedItems];
}

export function AiChatSpace({
  task,
  availableModels,
  onSelectModel,
  onPersistDraftPrompt,
  onSubmitConversationPrompt,
  agentRun,
  draft,
}: AiChatSpaceProps) {
  const [value, setValue] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const draftSubmissionDisabled =
    submitting ||
    task.conversationCanSubmit === false ||
    draft?.canStart === false ||
    draft?.state.kind === 'drafting' ||
    draft?.state.kind === 'ready';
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
  const modelSelectionDisabled =
    availableModels.length === 0 ||
    task.messages.length > 0 ||
    draftSubmissionDisabled ||
    runStarted;
  const localMessageItems: readonly AgentTranscriptItem[] = task.messages.map(
    (message) => ({
      kind: 'message',
      id: message.id,
      role: message.role,
      content: message.content,
    }),
  );
  const transcriptItems =
    selectedNode &&
    agentRun?.state.kind === 'failed' &&
    selectedNode.id === projection?.rootNodeId
      ? mergeMissingLocalMessages(localMessageItems, selectedNode.transcript)
      : (selectedNode?.transcript ?? localMessageItems);

  const handleSubmit = async (content: string) => {
    setSubmitting(true);
    setSubmissionError(null);
    try {
      const accepted = draft
        ? await onPersistDraftPrompt(content)
        : await onSubmitConversationPrompt(content);
      if (accepted === false) return;
      if (draft && !draft.start(content, task.selectedModel)) return;
      setValue('');
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView?.({ block: 'end' });
      });
    } catch (error) {
      setSubmissionError(
        error instanceof Error
          ? error.message
          : 'Conversation could not be saved',
      );
    } finally {
      setSubmitting(false);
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
        {/* `import.meta.env.DEV` and not the prop alone: a runtime prop keeps the
            reference live, so the status UI would ship to production even though it
            could never render. As a build-time constant the branch is unreachable
            and Rollup drops the component. */}
        {import.meta.env.DEV && draft ? (
          <div className='pb-2'>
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
            className='mb-2 space-y-1 rounded-md bg-app-control-hover px-3 py-2 text-title text-foreground-secondary'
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
          disabled={draftSubmissionDisabled || childSelected}
          sendDisabled={runStarted}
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
