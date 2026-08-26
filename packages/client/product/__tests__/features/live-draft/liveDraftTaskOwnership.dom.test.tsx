import { useState } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import { AiChatSpace } from '@/features/editor/ai-chat';
import {
  useWorkSpaceValue,
  type WorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import {
  useLiveDraft,
  type LiveDraftDependenciesV1,
} from '@/features/live-draft';
import type { CanvasWorkExecutor } from '@/features/live-draft/canvasWorkClient';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { EditorConversationPersistence } from '@/features/conversations';
import { renderWithDoc } from '../../_test-utils';

const MODELS: readonly AgentModelSummary[] = [
  { id: 'gpt-5.6-sol', displayName: 'GPT-5.6 Sol' },
];

const dependencies: LiveDraftDependenciesV1 = {
  gateway: {
    async *generate() {
      yield { kind: 'failed' } as const;
    },
  },
  projection: {
    show: async () => {
      throw new Error('a failed stream never projects');
    },
    clear: vi.fn(),
  },
  getLocalScene: () => null,
  getCommitTarget: () => null,
  getSlotPlacement: () => ({ x: 0, y: 0, width: 960 }),
  applyCandidate: async () => [],
  select: () => undefined,
  focus: () => undefined,
  focusBounds: () => undefined,
};

function TaskButton({
  task,
  workSpace,
}: Readonly<{
  task: WorkSpaceValue['tasks'][number];
  workSpace: WorkSpaceValue;
}>) {
  return (
    <button type='button' onClick={() => workSpace.selectTask(task.id)}>
      Open {task.id}
    </button>
  );
}

function Harness({
  draftDependencies = dependencies,
}: Readonly<{ draftDependencies?: LiveDraftDependenciesV1 }>) {
  const [open, setOpen] = useState(false);
  const workSpace = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels: MODELS,
  });
  const view = workSpace.view;
  const activeTask =
    view.kind === 'chat'
      ? (workSpace.tasks.find((task) => task.id === view.taskId) ?? null)
      : null;
  const draft = useLiveDraft(draftDependencies);
  const activeTaskId = activeTask?.id ?? null;

  return (
    <>
      <button type='button' onClick={workSpace.createTask}>
        New task
      </button>
      <button
        type='button'
        onClick={async () => {
          await draft.reset();
          workSpace.reset();
        }}
      >
        Reset editor state
      </button>
      {workSpace.tasks.map((task) => (
        <div key={task.id}>
          <TaskButton task={task} workSpace={workSpace} />
          <button
            type='button'
            onClick={() => {
              draft.cancelOwnedBy(task.id);
              workSpace.removeTask(task.id);
            }}
          >
            Delete {task.id}
          </button>
        </div>
      ))}
      {activeTask ? (
        <>
          <button
            type='button'
            disabled={!draft.canStart(activeTaskId)}
            onClick={() =>
              draft.start({
                taskId: activeTask.id,
                prompt: 'Canvas request',
                model: activeTask.selectedModel,
              })
            }
          >
            Start draft
          </button>
          <button
            type='button'
            onClick={() => {
              void draft.canvasWorkExecutor.execute({
                invocationId: `canvas-${activeTask.id}`,
                kind: 'canvas-generation',
                prompt: 'Provider canvas request',
                model: activeTask.selectedModel,
                scope: {
                  conversationId: activeTask.id,
                  workspaceId: 'workspace-1',
                  canvasTargetId: 'page-1',
                  rootRunId: 'root-run-1',
                },
              });
            }}
          >
            Start bridge draft
          </button>
          <AiChatSpace
            key={activeTask.id}
            agentRun={undefined}
            task={activeTask}
            availableModels={MODELS}
            onSelectModel={(model) =>
              workSpace.selectTaskModel(activeTask.id, model)
            }
            onSubmitConversationPrompt={() => false}
            draft={{
              state: draft.stateFor(activeTask.id),
              finish: draft.finish,
              cancel: draft.cancel,
            }}
          />
        </>
      ) : null}
    </>
  );
}

function SubmissionHarness({
  persistence,
  canvasWorkExecutor,
}: Readonly<{
  persistence: EditorConversationPersistence;
  canvasWorkExecutor: CanvasWorkExecutor;
}>) {
  const workSpace = useWorkSpaceValue({
    open: true,
    toggle: () => undefined,
    availableModels: MODELS,
    conversationPersistence: persistence,
    canvasWorkExecutor,
  });

  return (
    <button
      type='button'
      onClick={() =>
        void workSpace.submitConversationPrompt(
          'conversation-1',
          'Build one canvas',
        )
      }
    >
      Submit conversation
    </button>
  );
}

afterEach(cleanup);

describe('live draft task ownership', () => {
  it('does not start canvas from the persisted Conversation acceptance callback', async () => {
    const task: AiTask = {
      id: 'conversation-1',
      title: 'One flow',
      selectedModel: MODELS[0]!.id,
      messages: [],
    };
    const accepted: AiTask = {
      ...task,
      messages: [
        {
          id: 'message-user',
          turnId: 'turn-root',
          role: 'user',
          content: 'Build one canvas',
        },
      ],
    };
    const completed: AiTask = {
      ...accepted,
      messages: [
        ...accepted.messages,
        {
          id: 'message-assistant',
          turnId: 'turn-root',
          role: 'assistant',
          content: 'Root continued after canvas work.',
        },
      ],
    };
    const order: string[] = [];
    const persistence: EditorConversationPersistence = {
      initialTasks: [task],
      selectedConversationId: task.id,
      acceptFirstPrompt: vi.fn(async () => accepted),
      completePrompt: vi.fn(async (_task, _text, onAccepted) => {
        order.push('persisted');
        onAccepted?.(accepted);
        order.push('runtime');
        return completed;
      }),
      rename: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    };
    const executeCanvasWork = vi.fn();
    const canvasWorkExecutor: CanvasWorkExecutor = {
      execute: executeCanvasWork,
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => true),
    };
    const { user } = await renderWithDoc(
      <SubmissionHarness
        persistence={persistence}
        canvasWorkExecutor={canvasWorkExecutor}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Submit conversation' }),
    );

    await waitFor(() => expect(persistence.completePrompt).toHaveBeenCalled());
    expect(executeCanvasWork).not.toHaveBeenCalled();
    expect(order).toEqual(['persisted', 'runtime']);
  });

  it('does not leak a failed draft into a new task and preserves task A when selected again', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    const taskAButton = screen.getByRole('button', { name: /^Open task-/ });
    await user.click(screen.getByRole('button', { name: 'Start draft' }));
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: 'Draft progress' }),
      ).toBeTruthy(),
    );

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull();
    await user.click(taskAButton);

    expect(screen.getByRole('region', { name: 'Draft progress' })).toBeTruthy();
  });

  it('blocks another task until deleting the owner releases the shared run', async () => {
    const generate = vi.fn(async function* (
      _prompt: string,
      _model: string,
      signal: AbortSignal,
    ) {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      yield { kind: 'failed' as const };
    });
    const projectionClear = vi.fn();
    const draftDependencies: LiveDraftDependenciesV1 = {
      ...dependencies,
      gateway: { generate },
      projection: { ...dependencies.projection, clear: projectionClear },
    };
    const user = userEvent.setup();
    render(<Harness draftDependencies={draftDependencies} />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    const deleteOwner = screen.getByRole('button', { name: /^Delete task-/ });
    await user.click(screen.getByRole('button', { name: 'Start draft' }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Start draft' })
        .disabled,
    ).toBe(true);

    await user.click(deleteOwner);
    await waitFor(() => expect(projectionClear).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Start draft' })
          .disabled,
      ).toBe(false),
    );

    await user.click(screen.getByRole('button', { name: 'Start draft' }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
  });

  it('binds an admitted provider bridge draft to its conversation without transferring ownership on refusal', async () => {
    const generate = vi.fn(async function* (
      _prompt: string,
      _model: string,
      signal: AbortSignal,
    ) {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      yield {
        kind: 'cancelled' as const,
        runId: 'run-1',
        seq: 1,
        itemId: 'run-1:terminal',
        provenance: 'host' as const,
      };
    });
    const user = userEvent.setup();
    render(
      <Harness
        draftDependencies={{
          ...dependencies,
          gateway: { generate },
          getCommitTarget: () => ({
            doc: { id: 'workspace-1' },
            page: { id: 'page-1' },
          }) as never,
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'New task' }));
    const ownerButton = screen.getByRole('button', { name: /^Open task-/ });
    await user.click(
      screen.getByRole('button', { name: 'Start bridge draft' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel draft' })).toBeTruthy(),
    );

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Start bridge draft' }),
    );
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull();

    await user.click(ownerButton);
    expect(screen.getByRole('button', { name: 'Cancel draft' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel draft' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull(),
    );
  });

  it('cancels the owned run and clears its task during an editor reset', async () => {
    const generate = vi.fn(async function* (
      _prompt: string,
      _model: string,
      signal: AbortSignal,
    ) {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      yield { kind: 'failed' as const };
    });
    const projectionClear = vi.fn();
    const user = userEvent.setup();
    render(
      <Harness
        draftDependencies={{
          ...dependencies,
          gateway: { generate },
          projection: { ...dependencies.projection, clear: projectionClear },
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.click(screen.getByRole('button', { name: 'Start draft' }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));

    await user.click(
      screen.getByRole('button', { name: 'Reset editor state' }),
    );

    await waitFor(() => expect(projectionClear).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Open task-/ })).toBeNull();
  });
});
