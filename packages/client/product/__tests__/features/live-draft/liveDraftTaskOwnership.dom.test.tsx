import { useState } from 'react';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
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
  const draft = useLiveDraft(draftDependencies, activeTask?.id ?? null);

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
        <AiChatSpace
          key={activeTask.id}
          agentRun={undefined}
          task={activeTask}
          availableModels={MODELS}
          onSelectModel={(model) =>
            workSpace.selectTaskModel(activeTask.id, model)
          }
          onPersistDraftPrompt={(content) =>
            workSpace.persistDraftPrompt(activeTask.id, content)
          }
          onSubmitConversationPrompt={() => false}
          draft={draft}
        />
      ) : null}
    </>
  );
}

afterEach(cleanup);

describe('live draft task ownership', () => {
  it('does not leak a failed draft into a new task and preserves task A when selected again', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    const taskAButton = screen.getByRole('button', { name: /^Open task-/ });
    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Netflix');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: 'Draft progress' }),
      ).toBeTruthy(),
    );

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull();
    expect(
      within(screen.getByRole('log', { name: 'Conversation' })).queryByText(
        'Netflix',
      ),
    ).toBeNull();

    await user.click(taskAButton);

    expect(screen.getByRole('region', { name: 'Draft progress' })).toBeTruthy();
    expect(
      within(screen.getByRole('log', { name: 'Conversation' })).getByText(
        'Netflix',
      ),
    ).toBeTruthy();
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
    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Netflix');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(true);

    await user.click(deleteOwner);
    await waitFor(() => expect(projectionClear).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Send' })
          .disabled,
      ).toBe(false),
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Dashboard',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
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
    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Netflix');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));

    await user.click(
      screen.getByRole('button', { name: 'Reset editor state' }),
    );

    await waitFor(() => expect(projectionClear).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'AI chat' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Open task-/ })).toBeNull();
  });
});
