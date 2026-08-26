import { StrictMode, useState } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import { SpecializedWorkExecutorCapabilitySchema } from '@repo/api-contracts/specialized-work';
import { AiChatSpace } from '@/features/editor/ai-chat';
import {
  useWorkSpaceValue,
  type WorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import {
  useLiveDraft,
  type LiveDraftDependenciesV1,
} from '@/features/live-draft';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { EditorConversationPersistence } from '@/features/conversations';
import { renderWithDoc } from '../../_test-utils';

const specializedWorkApi = vi.hoisted(() => ({
  nextRequest: null as unknown,
  observe: vi.fn(async () =>
    (async function* () {
      if (specializedWorkApi.nextRequest !== null) {
        yield { kind: 'execute', request: specializedWorkApi.nextRequest };
      }
    })(),
  ),
  settle: vi.fn(async () => false),
  acknowledge: vi.fn(async () => true),
  status: vi.fn(async () => 'unknown' as const),
}));

vi.mock('@/shared/api/client', () => ({
  apiClient: { specializedWork: specializedWorkApi },
}));

const EXECUTOR_CAPABILITY = SpecializedWorkExecutorCapabilitySchema.parse(
  'executor-capability-12345678901234567890',
);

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
            onClick={() => {
              const scope = {
                conversationId: activeTask.id,
                workspaceId: 'workspace-1',
                rootRunId: 'root-run-1',
                target: { kind: 'canvas' as const, canvasTargetId: 'page-1' },
              };
              specializedWorkApi.nextRequest = {
                invocationId: `canvas-${activeTask.id}`,
                kind: 'canvas-generation',
                prompt: 'Provider canvas request',
                model: activeTask.selectedModel,
                scope,
              };
              void draft.connectSpecializedWorkScope(
                {
                  kind: 'specialized-work.scope-opened',
                  capability: EXECUTOR_CAPABILITY,
                  scope,
                },
                new AbortController().signal,
              );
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
  connectSpecializedWorkScope,
}: Readonly<{
  persistence: EditorConversationPersistence;
  connectSpecializedWorkScope: () => Promise<void>;
}>) {
  const workSpace = useWorkSpaceValue({
    open: true,
    toggle: () => undefined,
    availableModels: MODELS,
    conversationPersistence: persistence,
    connectSpecializedWorkScope,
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
    const connectSpecializedWorkScope = vi.fn(async () => undefined);
    const { user } = await renderWithDoc(
      <SubmissionHarness
        persistence={persistence}
        connectSpecializedWorkScope={connectSpecializedWorkScope}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Submit conversation' }),
    );

    await waitFor(() => expect(persistence.completePrompt).toHaveBeenCalled());
    expect(connectSpecializedWorkScope).not.toHaveBeenCalled();
    expect(order).toEqual(['persisted', 'runtime']);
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
      <StrictMode>
        <Harness
          draftDependencies={{
            ...dependencies,
            gateway: { generate },
            getCommitTarget: () =>
              ({
                doc: { id: 'workspace-1' },
                page: { id: 'page-1' },
              }) as never,
          }}
        />
      </StrictMode>,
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
      expect(
        screen.queryByRole('region', { name: 'Draft progress' }),
      ).toBeNull(),
    );
  });
});
