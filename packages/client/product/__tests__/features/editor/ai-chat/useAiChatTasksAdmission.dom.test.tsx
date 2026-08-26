import { useState } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunEvent, AgentModelSummary } from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { EditorConversationPersistence } from '@/features/conversations';
import { useAiChatTasks } from '@/features/editor/ai-chat/useAiChatTasks';

vi.mock('@repo/shared', () => ({ generateId: () => 'generated-id' }));
vi.mock('@/shared/api/client', () => ({
  apiClient: { ai: { stopNode: vi.fn(async () => false) } },
}));

const MODELS: readonly AgentModelSummary[] = [
  { id: 'gpt-5.6-sol', displayName: 'GPT-5.6 Sol' },
];
const initialTask: AiTask = {
  id: 'conversation-1',
  title: 'Canvas conversation',
  selectedModel: MODELS[0]!.id,
  messages: [],
};
const scopeOpened: SpecializedWorkScopeOpenedEvent = {
  kind: 'specialized-work.scope-opened',
  capability: 'executor-capability-12345678901234567890' as never,
  scope: {
    conversationId: initialTask.id,
    workspaceId: 'workspace-1',
    rootRunId: 'run-1',
    target: { kind: 'canvas', canvasTargetId: 'page-1' },
  },
};

function lifecycle(runId: string, turnId: string): readonly AgentRunEvent[] {
  return [
    {
      kind: 'run.opened',
      runId: runId as never,
      rootNodeId: 'root-1' as never,
    },
    {
      kind: 'agent.discovered',
      runId: runId as never,
      node: {
        id: 'root-1' as never,
        parentId: null,
        label: 'Root',
        status: 'running',
        capabilities: { directInput: false, targetedStop: false },
      },
    },
    {
      kind: 'turn.terminal',
      runId: runId as never,
      nodeId: 'root-1' as never,
      turnId: turnId as never,
      outcome: 'completed',
    },
    { kind: 'run.terminal', runId: runId as never, outcome: 'completed' },
  ];
}

function Harness({
  persistence,
  connectSpecializedWorkScope,
}: Readonly<{
  persistence: EditorConversationPersistence;
  connectSpecializedWorkScope: (
    opened: SpecializedWorkScopeOpenedEvent,
    signal: AbortSignal,
  ) => Promise<void>;
}>) {
  const [completed, setCompleted] = useState(0);
  const tasks = useAiChatTasks({
    availableModels: MODELS,
    conversationPersistence: persistence,
    connectSpecializedWorkScope,
  });
  return (
    <>
      <output>{completed}</output>
      <button
        type='button'
        onClick={async () => {
          if (
            await tasks.submitConversationPrompt(
              initialTask.id,
              `Prompt ${completed + 1}`,
            )
          ) {
            setCompleted((current) => current + 1);
          }
        }}
      >
        Submit durable prompt
      </button>
    </>
  );
}

afterEach(cleanup);

describe('useAiChatTasks ready-preview admission', () => {
  it('admits the next durable prompt after root terminal while its preview remains ready', async () => {
    let completedTurns = 0;
    let previewReady = false;
    const persistence: EditorConversationPersistence = {
      initialTasks: [initialTask],
      selectedConversationId: initialTask.id,
      acceptFirstPrompt: vi.fn(async () => initialTask),
      completePrompt: vi.fn(
        async (_task, text, onAccepted, onEvent, onScopeOpened) => {
          const turn = ++completedTurns;
          const accepted: AiTask = {
            ...initialTask,
            messages: [
              {
                id: `user-${turn}`,
                turnId: `turn-${turn}`,
                role: 'user',
                content: text,
              },
            ],
          };
          onAccepted?.(accepted);
          onScopeOpened?.({
            ...scopeOpened,
            scope: { ...scopeOpened.scope, rootRunId: `run-${turn}` },
          });
          for (const event of lifecycle(`run-${turn}`, `turn-${turn}`)) {
            onEvent?.(event);
          }
          const completed: AiTask = {
            ...accepted,
            messages: [
              ...accepted.messages,
              {
                id: `assistant-${turn}`,
                turnId: `turn-${turn}`,
                role: 'assistant' as const,
                content: `Completed ${turn}`,
              },
            ],
          };
          return completed;
        },
      ),
      rename: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    };
    const connectionSignals: AbortSignal[] = [];
    const connectSpecializedWorkScope = vi.fn(
      async (_opened: SpecializedWorkScopeOpenedEvent, signal: AbortSignal) => {
        connectionSignals.push(signal);
        previewReady = true;
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    const user = userEvent.setup();
    render(
      <Harness
        persistence={persistence}
        connectSpecializedWorkScope={connectSpecializedWorkScope}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Submit durable prompt' }),
    );
    await waitFor(() => expect(screen.getByText('1')).toBeTruthy());
    expect(previewReady).toBe(true);
    expect(connectionSignals[0]?.aborted).toBe(true);

    await user.click(
      screen.getByRole('button', { name: 'Submit durable prompt' }),
    );
    await waitFor(() => expect(screen.getByText('2')).toBeTruthy());

    expect(persistence.completePrompt).toHaveBeenCalledTimes(2);
    expect(connectSpecializedWorkScope).toHaveBeenCalledTimes(2);
    expect(previewReady).toBe(true);
  });
});
