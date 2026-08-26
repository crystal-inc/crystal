import { useState } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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

function Harness() {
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
  const pendingTask =
    view.kind === 'new-task'
      ? {
          id: view.composerId,
          title: 'New task',
          messages: [],
          selectedModel: view.selectedModel,
        }
      : null;
  const visibleTask = activeTask ?? pendingTask;
  const draft = useLiveDraft(dependencies, visibleTask?.id ?? null);

  return (
    <>
      <button type='button' onClick={workSpace.createTask}>
        New task
      </button>
      {workSpace.tasks.map((task) => (
        <TaskButton key={task.id} task={task} workSpace={workSpace} />
      ))}
      {visibleTask ? (
        <AiChatSpace
          key={visibleTask.id}
          task={visibleTask}
          availableModels={MODELS}
          onSelectModel={(model) =>
            workSpace.selectTaskModel(visibleTask.id, model)
          }
          onRecordPrompt={(content, attachments) => {
            if (view.kind === 'new-task') {
              workSpace.createTaskFromPrompt(content, attachments);
              return;
            }
            workSpace.recordPrompt(visibleTask.id, content, attachments);
          }}
          draft={draft}
        />
      ) : null}
    </>
  );
}

function ProspectiveTaskHarness() {
  const draft = useLiveDraft(dependencies, null);
  const [accepted, setAccepted] = useState(false);

  return (
    <>
      <output aria-label='Prospective draft accepted'>
        {String(accepted)}
      </output>
      <button
        type='button'
        onClick={() => {
          setAccepted(
            Reflect.apply(draft.start, undefined, [
              'Build from canvas',
              'gpt-5.6-sol',
              'task-from-canvas',
            ]),
          );
        }}
      >
        Start canvas task
      </button>
    </>
  );
}

afterEach(cleanup);

describe('live draft task ownership', () => {
  it('accepts an explicit owner for a task created by the same canvas submit', async () => {
    const user = userEvent.setup();
    render(<ProspectiveTaskHarness />);

    await user.click(screen.getByRole('button', { name: 'Start canvas task' }));

    expect(screen.getByLabelText('Prospective draft accepted').textContent).toBe(
      'true',
    );
  });

  it('does not leak a failed draft into a new task and preserves task A when selected again', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Netflix');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const taskAButton = screen.getByRole('button', { name: /^Open task-/ });
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Draft progress' })).toBeTruthy(),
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
});
