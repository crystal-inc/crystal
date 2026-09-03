import { useState } from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunEvent, AgentModelSummary } from '@repo/api-contracts';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { EditorConversationPersistence } from '@/features/conversations';
import { useAiChatTasks } from '@/features/editor/ai-chat/useAiChatTasks';
import { renderWithDoc } from '../../../_test-utils';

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
  connectCanvasWorkScope,
}: Readonly<{
  persistence: EditorConversationPersistence;
  connectCanvasWorkScope: (
    opened: SpecializedWorkScopeOpenedEvent,
    signal: AbortSignal,
  ) => Promise<void>;
}>) {
  const [completed, setCompleted] = useState(0);
  const tasks = useAiChatTasks({
    availableModels: MODELS,
    conversationPersistence: persistence,
    connectCanvasWorkScope,
  });
  return (
    <>
      <output>{completed}</output>
      <output aria-label='agent run'>
        {tasks.agentRun(initialTask.id).state.kind}
      </output>
      <output aria-label='messages'>
        {tasks.tasks
          .find((task) => task.id === initialTask.id)
          ?.messages.map((message) => message.content)
          .join('|')}
      </output>
      <output aria-label='pending messages'>
        {tasks
          .pendingMessages(initialTask.id)
          .map((message) => `${message.id}:${message.content}`)
          .join('|')}
      </output>
      <button
        type='button'
        onClick={async () => {
          if (
            await tasks.sendMessage(initialTask.id, `Prompt ${completed + 1}`)
          ) {
            setCompleted((current) => current + 1);
          }
        }}
      >
        Submit durable prompt
      </button>
      <button
        type='button'
        onClick={() => void tasks.sendMessage(initialTask.id, 'Steer message')}
      >
        Steer active root
      </button>
      <button
        type='button'
        onClick={() => tasks.agentRun(initialTask.id).cancel()}
      >
        Cancel active run
      </button>
    </>
  );
}

afterEach(cleanup);

describe('useAiChatTasks ready-preview admission', () => {
  it('cancels the accepted provider stream through its submission signal', async () => {
    let observedSignal: AbortSignal | undefined;
    let canvasWorkSignal: AbortSignal | undefined;
    const persistence: EditorConversationPersistence = {
      initialTasks: [initialTask],
      selectedConversationId: initialTask.id,
      sendMessage: vi.fn(
        async (
          _task,
          text,
          onAccepted,
          onEvent,
          onScopeOpened,
          _clientMessageId,
          signal,
        ) => {
          observedSignal = signal;
          const accepted: AiTask = {
            ...initialTask,
            messages: [
              {
                id: 'user-cancelled',
                turnId: 'turn-cancelled',
                role: 'user',
                content: text,
              },
            ],
          };
          onAccepted?.(accepted);
          onScopeOpened?.(scopeOpened);
          onEvent?.({
            kind: 'run.opened',
            runId: 'run-cancelled' as never,
            rootNodeId: 'root-cancelled' as never,
          });
          onEvent?.({
            kind: 'agent.discovered',
            runId: 'run-cancelled' as never,
            node: {
              id: 'root-cancelled' as never,
              parentId: null,
              label: 'Root',
              status: 'running',
              capabilities: { directInput: false, targetedStop: false },
            },
          });
          await new Promise<void>((resolve) =>
            signal?.addEventListener('abort', () => resolve(), { once: true }),
          );
          onEvent?.({
            kind: 'turn.terminal',
            runId: 'run-cancelled' as never,
            nodeId: 'root-cancelled' as never,
            turnId: 'turn-cancelled' as never,
            outcome: 'interrupted',
          });
          onEvent?.({
            kind: 'run.terminal',
            runId: 'run-cancelled' as never,
            outcome: 'interrupted',
          });
          return accepted;
        },
      ),
      rename: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    };
    const { user } = await renderWithDoc(
      <Harness
        persistence={persistence}
        connectCanvasWorkScope={vi.fn(async (_opened, signal) => {
          canvasWorkSignal = signal;
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Submit durable prompt' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'agent run' }).textContent,
      ).toBe('running'),
    );

    await user.click(screen.getByRole('button', { name: 'Cancel active run' }));

    expect(observedSignal?.aborted).toBe(true);
    await waitFor(() => expect(canvasWorkSignal?.aborted).toBe(true));
    expect(canvasWorkSignal?.reason).toBe('cancelled');
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'agent run' }).textContent,
      ).toBe('terminal'),
    );
  });

  it('admits the next durable prompt after root terminal while its preview remains ready', async () => {
    let completedTurns = 0;
    let previewReady = false;
    const persistence: EditorConversationPersistence = {
      initialTasks: [initialTask],
      selectedConversationId: initialTask.id,
      sendMessage: vi.fn(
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
    const connectCanvasWorkScope = vi.fn(
      async (_opened: SpecializedWorkScopeOpenedEvent, signal: AbortSignal) => {
        connectionSignals.push(signal);
        previewReady = true;
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
    );
    const { user } = await renderWithDoc(
      <Harness
        persistence={persistence}
        connectCanvasWorkScope={connectCanvasWorkScope}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Submit durable prompt' }),
    );
    await waitFor(() => expect(screen.getByText('1')).toBeTruthy());
    expect(previewReady).toBe(true);
    expect(connectionSignals[0]?.aborted).toBe(true);
    expect(connectionSignals[0]?.reason).toBe('disconnected');

    await user.click(
      screen.getByRole('button', { name: 'Submit durable prompt' }),
    );
    await waitFor(() => expect(screen.getByText('2')).toBeTruthy());

    expect(persistence.sendMessage).toHaveBeenCalledTimes(2);
    expect(connectCanvasWorkScope).toHaveBeenCalledTimes(2);
    expect(previewReady).toBe(true);
  });

  it('keeps the active projection and local input when a root message arrives mid-run', async () => {
    let releaseFirst!: () => void;
    const firstPending = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    let releaseSteer!: () => void;
    const steerPending = new Promise<void>((resolve) => {
      releaseSteer = resolve;
    });
    let steerClientMessageId = '';
    const persistence: EditorConversationPersistence = {
      initialTasks: [initialTask],
      selectedConversationId: initialTask.id,
      sendMessage: vi.fn(
        async (
          _task,
          text,
          onAccepted,
          onEvent,
          _onScopeOpened,
          clientMessageId,
        ) => {
          calls += 1;
          if (calls === 2) {
            steerClientMessageId = clientMessageId ?? '';
            await steerPending;
            onEvent?.({
              kind: 'transcript.upserted',
              runId: 'run-active' as never,
              nodeId: 'root-active' as never,
              turnId: 'turn-1' as never,
              phase: 'final',
              item: {
                kind: 'message',
                id: steerClientMessageId,
                role: 'user',
                content: text,
              },
            });
            return initialTask;
          }
          const accepted = {
            ...initialTask,
            messages: [
              {
                id: 'user-1',
                turnId: 'turn-1',
                role: 'user' as const,
                content: text,
              },
            ],
          };
          onAccepted?.(accepted);
          onEvent?.({
            kind: 'run.opened',
            runId: 'run-active' as never,
            rootNodeId: 'root-active' as never,
          });
          onEvent?.({
            kind: 'agent.discovered',
            runId: 'run-active' as never,
            node: {
              id: 'root-active' as never,
              parentId: null,
              label: 'Root',
              status: 'running',
              capabilities: { directInput: true, targetedStop: true },
            },
          });
          await firstPending;
          onEvent?.({
            kind: 'turn.terminal',
            runId: 'run-active' as never,
            nodeId: 'root-active' as never,
            turnId: 'turn-1' as never,
            outcome: 'completed',
          });
          onEvent?.({
            kind: 'run.terminal',
            runId: 'run-active' as never,
            outcome: 'completed',
          });
          return {
            ...accepted,
            messages: [
              ...accepted.messages,
              {
                id: 'assistant-1',
                turnId: 'turn-1',
                role: 'assistant' as const,
                content: 'Done',
              },
            ],
          };
        },
      ),
      rename: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    };
    const { user } = await renderWithDoc(
      <Harness
        persistence={persistence}
        connectCanvasWorkScope={vi.fn(async () => undefined)}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Submit durable prompt' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'agent run' }).textContent,
      ).toBe('running'),
    );
    await user.click(screen.getByRole('button', { name: 'Steer active root' }));
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'pending messages' }).textContent,
      ).toContain('Steer message'),
    );
    expect(steerClientMessageId).not.toBe('');
    expect(
      screen.getByRole('status', { name: 'messages' }).textContent,
    ).not.toContain('Steer message');
    expect(screen.getByRole('status', { name: 'agent run' }).textContent).toBe(
      'running',
    );

    releaseSteer();
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'pending messages' }).textContent,
      ).toBe(''),
    );

    releaseFirst();
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'agent run' }).textContent,
      ).toBe('terminal'),
    );
  });

  it('removes the pending steer when the run boundary admits it as a durable turn', async () => {
    let releaseFirst!: () => void;
    const firstPending = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const persistence: EditorConversationPersistence = {
      initialTasks: [initialTask],
      selectedConversationId: initialTask.id,
      sendMessage: vi.fn(
        async (
          _task,
          text,
          onAccepted,
          onEvent,
          _onScopeOpened,
          clientMessageId,
        ) => {
          calls += 1;
          const accepted: AiTask = {
            ...initialTask,
            messages: [
              {
                id: calls === 1 ? 'user-1' : 'user-2',
                turnId: calls === 1 ? 'turn-1' : 'turn-2',
                role: 'user',
                content: text,
              },
            ],
          };
          onAccepted?.(accepted);
          if (calls === 2) {
            expect(clientMessageId).toMatch(/^message-/);
            return accepted;
          }
          onEvent?.({
            kind: 'run.opened',
            runId: 'run-active' as never,
            rootNodeId: 'root-active' as never,
          });
          onEvent?.({
            kind: 'agent.discovered',
            runId: 'run-active' as never,
            node: {
              id: 'root-active' as never,
              parentId: null,
              label: 'Root',
              status: 'running',
              capabilities: { directInput: true, targetedStop: true },
            },
          });
          await firstPending;
          return accepted;
        },
      ),
      rename: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    };
    const { user } = await renderWithDoc(
      <Harness
        persistence={persistence}
        connectCanvasWorkScope={vi.fn(async () => undefined)}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Submit durable prompt' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'agent run' }).textContent,
      ).toBe('running'),
    );
    await user.click(screen.getByRole('button', { name: 'Steer active root' }));

    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'pending messages' }).textContent,
      ).toBe(''),
    );
    expect(screen.getByRole('status', { name: 'messages' }).textContent).toBe(
      'Steer message',
    );

    releaseFirst();
  });
});
