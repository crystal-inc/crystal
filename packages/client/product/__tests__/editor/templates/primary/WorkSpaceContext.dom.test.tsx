import { useState } from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWorkSpaceValue } from '@/features/editor/templates/primary/WorkSpaceContext';
import type { AgentModelSummary } from '@repo/api-contracts';
import {
  conversationToAiTask,
  createConversationApplication,
  InMemoryConversationRepository,
  type Conversation,
  type ConversationApplication,
  type EditorConversationPersistence,
} from '@/features/conversations';
import { renderWithDoc } from '../../../_test-utils';

const MODELS: readonly AgentModelSummary[] = [
  { id: 'claude-sonnet', displayName: 'Claude Sonnet' },
  { id: 'claude-opus', displayName: 'Claude Opus' },
];

function Harness({
  models = MODELS,
}: {
  models?: readonly AgentModelSummary[];
}) {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels: models,
  });
  const activeTaskId = value.view.kind === 'chat' ? value.view.taskId : null;
  const activeTask =
    activeTaskId === null
      ? null
      : (value.tasks.find((task) => task.id === activeTaskId) ?? null);

  return (
    <>
      <output aria-label='Panel open'>{String(value.open)}</output>
      <output aria-label='Workspace view'>{value.view.kind}</output>
      <output aria-label='Task title'>{activeTask?.title ?? ''}</output>
      <output aria-label='Selected model'>
        {activeTask?.selectedModel ?? ''}
      </output>
      <output aria-label='Task models'>
        {value.tasks.map((task) => task.selectedModel).join(',')}
      </output>
      <button type='button' onClick={value.createTask}>
        New task
      </button>
      <button type='button' onClick={value.showTokens}>
        Tokens
      </button>
      <button type='button' onClick={value.reset}>
        Reset
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.renameTask(activeTask.id, 'Hero polish');
        }}
      >
        Rename active
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.selectTaskModel(activeTask.id, 'claude-opus');
        }}
      >
        Select Opus
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.selectTaskModel(activeTask.id, 'claude-sonnet');
        }}
      >
        Select Sonnet
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.selectTaskModel(activeTask.id, 'missing-model');
        }}
      >
        Select unavailable
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.duplicateTask(activeTask.id);
        }}
      >
        Duplicate active
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.removeTask(activeTask.id);
        }}
      >
        Delete active
      </button>
    </>
  );
}

function PersistedHarness({
  application,
  initialTasks,
  selectedConversationId,
  onLocalDeleted,
  onPublished,
}: {
  application: ConversationApplication;
  initialTasks: ReturnType<typeof conversationToAiTask>[];
  selectedConversationId?: string;
  onLocalDeleted?: () => void;
  onPublished?: (conversation: Conversation) => void;
}) {
  const [open, setOpen] = useState(false);
  const changed = vi.fn(async () => undefined);
  const persistence: EditorConversationPersistence = {
    initialTasks,
    selectedConversationId,
    acceptFirstPrompt: async (task, text) => {
      const accepted = await application.acceptFirstPrompt({
        conversationId: task.id,
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        selectedModel: task.selectedModel,
        text,
      });
      onPublished?.(accepted);
      await changed();
      return conversationToAiTask(accepted);
    },
    completePrompt: async (task, text, onAccepted) => {
      const completed = await application.submitPrompt(
        {
          conversationId: task.id,
          workspaceId: 'workspace-1',
          canvasTargetId: 'page-1',
          selectedModel: task.selectedModel,
          text,
        },
        {
          onAccepted: (accepted) => {
            onPublished?.(accepted);
            onAccepted?.(
              conversationToAiTask(accepted, { pendingIsLive: true }),
            );
          },
        },
      );
      onPublished?.(completed);
      await changed();
      return conversationToAiTask(completed);
    },
    rename: async (conversationId, title) => {
      await application.rename(conversationId, title);
      await changed();
    },
    delete: async (conversationId, onDeleted) => {
      await application.delete(conversationId, { onDeleted });
    },
  };
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels: MODELS,
    conversationPersistence: persistence,
  });
  const activeTaskId = value.view.kind === 'chat' ? value.view.taskId : null;
  const activeTask = value.tasks.find((task) => task.id === activeTaskId);

  return (
    <>
      <output aria-label='Persisted view'>{value.view.kind}</output>
      <output aria-label='Persisted task id'>{activeTask?.id ?? ''}</output>
      <output aria-label='Persisted task title'>
        {activeTask?.title ?? ''}
      </output>
      <output aria-label='Persisted message'>
        {activeTask?.messages[0]?.content ?? ''}
      </output>
      <output aria-label='Persisted latest message'>
        {activeTask?.messages.at(-1)?.content ?? ''}
      </output>
      <output aria-label='Persisted submission states'>
        {value.tasks
          .map((task) => String(task.conversationCanSubmit))
          .join(',')}
      </output>
      <output aria-label='Persisted notice counts'>
        {value.tasks
          .map((task) => String(task.conversationNotices?.length ?? 0))
          .join(',')}
      </output>
      <output aria-label='Persisted notices'>
        {value.tasks
          .map((task) =>
            (task.conversationNotices ?? [])
              .map((notice) => notice.message)
              .join('|'),
          )
          .join(',')}
      </output>
      <output aria-label='Persisted task ids'>
        {value.tasks.map((task) => task.id).join(',')}
      </output>
      <button type='button' onClick={value.createTask}>
        New persisted task
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask)
            void value.submitConversationPrompt(
              activeTask.id,
              'Text chat prompt',
            );
        }}
      >
        Complete text prompt
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.renameTask(activeTask.id, 'Persisted rename');
        }}
      >
        Rename persisted task
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.duplicateTask(activeTask.id);
        }}
      >
        Duplicate persisted task
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.removeTask(activeTask.id, onLocalDeleted);
        }}
      >
        Delete persisted task
      </button>
    </>
  );
}

function RemountingPersistedHarness({
  application,
  conversation,
}: {
  application: ConversationApplication;
  conversation: Conversation;
}) {
  const [mounted, setMounted] = useState(true);
  const [initialTasks, setInitialTasks] = useState([
    conversationToAiTask(conversation),
  ]);

  return (
    <>
      <button type='button' onClick={() => setMounted(false)}>
        Leave editor
      </button>
      <button type='button' onClick={() => setMounted(true)}>
        Reopen editor
      </button>
      {mounted ? (
        <PersistedHarness
          application={application}
          initialTasks={initialTasks}
          selectedConversationId={conversation.id}
          onPublished={(published) =>
            setInitialTasks([conversationToAiTask(published)])
          }
        />
      ) : null}
    </>
  );
}

afterEach(cleanup);

describe('useWorkSpaceValue', () => {
  it('creates, renames, and removes a task, then returns to Tokens', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    expect(screen.getByLabelText('Workspace view').textContent).toBe('chat');
    expect(screen.getByLabelText('Task title').textContent).toBe(
      'Untitled task',
    );

    await user.click(screen.getByRole('button', { name: 'Rename active' }));
    expect(screen.getByLabelText('Task title').textContent).toBe('Hero polish');

    await user.click(screen.getByRole('button', { name: 'Delete active' }));
    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('false');
  });

  it('defaults to the first available model, permits only available changes, and duplicates it', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-sonnet',
    );

    await user.click(
      screen.getByRole('button', { name: 'Select unavailable' }),
    );
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-sonnet',
    );

    await user.click(screen.getByRole('button', { name: 'Select Opus' }));
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-opus',
    );
    await user.click(screen.getByRole('button', { name: 'Duplicate active' }));
    expect(screen.getByLabelText('Task models').textContent).toBe(
      'claude-opus,claude-opus',
    );

    await user.click(screen.getByRole('button', { name: 'Select Sonnet' }));
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-sonnet',
    );
  });

  it('does not create a task when no model is available', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<Harness models={[]} />);

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
    expect(screen.getByLabelText('Task models').textContent).toBe('');
  });

  it('clears mounted task history and returns to Tokens', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
    expect(screen.getByLabelText('Task models').textContent).toBe('');
  });

  it('restores a selected conversation and persists its manual rename', async () => {
    const user = userEvent.setup();
    const repository = new InMemoryConversationRepository();
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: (() => {
        const ids = ['turn-1', 'message-1'];
        return () => ids.shift() ?? 'unexpected';
      })(),
    });
    const conversation = await application.acceptFirstPrompt({
      conversationId: 'conversation-1',
      workspaceId: 'workspace-1',
      canvasTargetId: 'page-1',
      selectedModel: 'claude-sonnet',
      text: 'Restore this text',
    });

    await renderWithDoc(
      <PersistedHarness
        application={application}
        initialTasks={[conversationToAiTask(conversation)]}
        selectedConversationId='conversation-1'
      />,
    );

    expect(screen.getByLabelText('Persisted view').textContent).toBe('chat');
    expect(screen.getByLabelText('Persisted message').textContent).toBe(
      'Restore this text',
    );
    await user.click(
      screen.getByRole('button', { name: 'Rename persisted task' }),
    );
    await waitFor(async () => {
      expect((await application.read('conversation-1'))?.title).toBe(
        'Persisted rename',
      );
    });
    expect(screen.getByLabelText('Persisted task title').textContent).toBe(
      'Persisted rename',
    );
  });

  it('deletes a selected persisted conversation and selects the deterministic sibling fallback', async () => {
    const user = userEvent.setup();
    const first: Conversation = {
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'First',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'first-reference',
      turns: [],
    };
    const second: Conversation = {
      ...first,
      id: 'conversation-2',
      title: 'Second',
      continuationReference: 'second-reference',
    };
    const application = createConversationApplication(
      new InMemoryConversationRepository([first, second]),
    );
    await renderWithDoc(
      <PersistedHarness
        application={application}
        initialTasks={[
          conversationToAiTask(first),
          conversationToAiTask(second),
        ]}
        selectedConversationId={first.id}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Delete persisted task' }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Persisted task id').textContent).toBe(
        second.id,
      );
    });
    await expect(application.read(first.id)).resolves.toBeNull();
  });

  it('keeps the persisted task selected when local deletion fails', async () => {
    const user = userEvent.setup();
    const conversation: Conversation = {
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Keep me',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'opaque-reference',
      turns: [],
    };
    const stored = new InMemoryConversationRepository([conversation]);
    const application = createConversationApplication({
      create: (value) => stored.create(value),
      read: (id) => stored.read(id),
      list: () => stored.list(),
      replace: (value) => stored.replace(value),
      delete: async () => {
        throw new Error('local persistence failed');
      },
    });
    const onLocalDeleted = vi.fn();
    await renderWithDoc(
      <PersistedHarness
        application={application}
        initialTasks={[conversationToAiTask(conversation)]}
        selectedConversationId={conversation.id}
        onLocalDeleted={onLocalDeleted}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Delete persisted task' }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Persisted task id').textContent).toBe(
        conversation.id,
      );
    });
    await expect(application.read(conversation.id)).resolves.toEqual(
      conversation,
    );
    expect(onLocalDeleted).not.toHaveBeenCalled();
  });

  it('notifies confirmed local deletion before slow native cleanup completes', async () => {
    const user = userEvent.setup();
    const conversation: Conversation = {
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Delete locally first',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'opaque-reference',
      turns: [],
    };
    let releaseCleanup!: () => void;
    const cleanupPending = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const application = createConversationApplication(
      new InMemoryConversationRepository([conversation]),
      {
        runtime: {
          async completeTurn() {
            return { kind: 'failed', continuationReference: null };
          },
          async deleteSession() {
            await cleanupPending;
            return { kind: 'deleted' };
          },
        },
      },
    );
    const onLocalDeleted = vi.fn();
    await renderWithDoc(
      <PersistedHarness
        application={application}
        initialTasks={[conversationToAiTask(conversation)]}
        selectedConversationId={conversation.id}
        onLocalDeleted={onLocalDeleted}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Delete persisted task' }),
    );

    await waitFor(() => expect(onLocalDeleted).toHaveBeenCalledOnce());
    expect(screen.getByLabelText('Persisted view').textContent).toBe('tokens');
    releaseCleanup();
  });

  it('does not overwrite a task created while persisted deletion is pending', async () => {
    const user = userEvent.setup();
    const first: Conversation = {
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'First',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'first-reference',
      turns: [],
    };
    const second: Conversation = {
      ...first,
      id: 'conversation-2',
      title: 'Second',
      continuationReference: 'second-reference',
    };
    const stored = new InMemoryConversationRepository([first, second]);
    let deletionStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      deletionStarted = resolve;
    });
    let releaseDeletion!: () => void;
    const pending = new Promise<void>((resolve) => {
      releaseDeletion = resolve;
    });
    const application = createConversationApplication({
      create: (value) => stored.create(value),
      read: (id) => stored.read(id),
      list: () => stored.list(),
      replace: (value) => stored.replace(value),
      async delete(id) {
        deletionStarted();
        await pending;
        await stored.delete(id);
      },
    });
    await renderWithDoc(
      <PersistedHarness
        application={application}
        initialTasks={[
          conversationToAiTask(first),
          conversationToAiTask(second),
        ]}
        selectedConversationId={first.id}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Delete persisted task' }),
    );
    await started;
    await user.click(
      screen.getByRole('button', { name: 'New persisted task' }),
    );
    const createdTaskId =
      screen.getByLabelText('Persisted task id').textContent!;

    releaseDeletion();

    await waitFor(() => {
      expect(screen.getByLabelText('Persisted task ids').textContent).toBe(
        `${createdTaskId},${second.id}`,
      );
    });
    expect(screen.getByLabelText('Persisted task id').textContent).toBe(
      createdTaskId,
    );
  });

  it('does not carry persisted lifecycle state into an unpersisted duplicate', async () => {
    const user = userEvent.setup();
    const conversation: Conversation = {
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Unavailable conversation',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'unavailable',
      continuationReference: 'missing-reference',
      turns: [
        {
          id: 'turn-1',
          status: 'failed',
          createdAt: 2,
          entries: [
            {
              kind: 'user-message',
              id: 'message-1',
              createdAt: 2,
              text: 'Persisted prompt',
            },
          ],
          error: 'The native conversation is unavailable',
        },
      ],
    };
    const application = createConversationApplication(
      new InMemoryConversationRepository([conversation]),
    );

    await renderWithDoc(
      <PersistedHarness
        application={application}
        initialTasks={[conversationToAiTask(conversation)]}
        selectedConversationId={conversation.id}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Duplicate persisted task' }),
    );

    expect(
      screen.getByLabelText('Persisted submission states').textContent,
    ).toBe('false,undefined');
    expect(screen.getByLabelText('Persisted notice counts').textContent).toBe(
      '1,0',
    );
  });

  it('persists a new task before completing its first durable prompt', async () => {
    const user = userEvent.setup();
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    let releaseRuntime!: () => void;
    const runtimePending = new Promise<void>((resolve) => {
      releaseRuntime = resolve;
    });
    const application = createConversationApplication(
      new InMemoryConversationRepository(),
      {
        now: () => 200,
        generateId: () => crypto.randomUUID(),
        runtime: {
          async completeTurn() {
            runtimeStarted();
            await runtimePending;
            return { kind: 'interrupted', continuationReference: null };
          },
        },
      },
    );
    await renderWithDoc(
      <PersistedHarness application={application} initialTasks={[]} />,
    );

    await user.click(
      screen.getByRole('button', { name: 'New persisted task' }),
    );
    const conversationId =
      screen.getByLabelText('Persisted task id').textContent!;
    await user.click(
      screen.getByRole('button', { name: 'Complete text prompt' }),
    );
    await started;

    await waitFor(async () => {
      expect(await application.read(conversationId)).toEqual(
        expect.objectContaining({
          id: conversationId,
          workspaceId: 'workspace-1',
          title: 'Text chat prompt',
          selectedModel: 'claude-sonnet',
          turns: [
            expect.objectContaining({
              status: 'pending',
              entries: [
                expect.objectContaining({
                  kind: 'user-message',
                  text: 'Text chat prompt',
                }),
              ],
            }),
          ],
        }),
      );
    });
    releaseRuntime();
  });

  it('keeps a locally owned pending turn live while persisted history catches up', async () => {
    const user = userEvent.setup();
    const conversation: Conversation = {
      version: 1,
      id: 'conversation-live',
      workspaceId: 'workspace-1',
      title: 'Live conversation',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'exact-reference',
      turns: [],
    };
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    let releaseRuntime!: () => void;
    const runtimePending = new Promise<void>((resolve) => {
      releaseRuntime = resolve;
    });
    const application = createConversationApplication(
      new InMemoryConversationRepository([conversation]),
      {
        now: () => 200,
        generateId: () => crypto.randomUUID(),
        runtime: {
          async completeTurn() {
            runtimeStarted();
            await runtimePending;
            return {
              kind: 'completed',
              continuationReference: 'exact-reference',
              parts: [
                { kind: 'text', phase: 'final', text: 'Completed response' },
              ],
            };
          },
        },
      },
    );
    await renderWithDoc(
      <RemountingPersistedHarness
        application={application}
        conversation={conversation}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Complete text prompt' }),
    );
    await started;
    await waitFor(() =>
      expect(screen.getByLabelText('Persisted notices').textContent).not.toBe(
        '',
      ),
    );
    const noticeWhileRunning = screen.getByLabelText(
      'Persisted notices',
    ).textContent;

    releaseRuntime();
    await waitFor(() =>
      expect(
        screen.getByLabelText('Persisted latest message').textContent,
      ).toBe('Completed response'),
    );
    expect(noticeWhileRunning).toBe('The agent is working on this turn');
    expect(screen.getByLabelText('Persisted notices').textContent).toBe('');
  });

  it('orders deletion after pending first-prompt persistence so the chat cannot resurface', async () => {
    const user = userEvent.setup();
    const stored = new InMemoryConversationRepository();
    let persistenceStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      persistenceStarted = resolve;
    });
    let releasePersistence!: () => void;
    const pending = new Promise<void>((resolve) => {
      releasePersistence = resolve;
    });
    const application = createConversationApplication(
      {
        async create(conversation) {
          persistenceStarted();
          await pending;
          await stored.create(conversation);
        },
        read: (id) => stored.read(id),
        list: () => stored.list(),
        replace: (conversation) => stored.replace(conversation),
        delete: (id) => stored.delete(id),
      },
      {
        runtime: {
          async completeTurn() {
            return { kind: 'interrupted', continuationReference: null };
          },
        },
      },
    );
    await renderWithDoc(
      <PersistedHarness application={application} initialTasks={[]} />,
    );
    await user.click(
      screen.getByRole('button', { name: 'New persisted task' }),
    );
    const conversationId =
      screen.getByLabelText('Persisted task id').textContent!;

    await user.click(
      screen.getByRole('button', { name: 'Complete text prompt' }),
    );
    await started;
    await user.click(
      screen.getByRole('button', { name: 'Delete persisted task' }),
    );

    releasePersistence();
    await waitFor(() => {
      expect(screen.getByLabelText('Persisted view').textContent).toBe(
        'tokens',
      );
    });
    await expect(application.read(conversationId)).resolves.toBeNull();
  });

  it('removes an active text chat immediately and never resurfaces it after abort', async () => {
    const user = userEvent.setup();
    const conversation: Conversation = {
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Active chat',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'exact-existing-reference',
      turns: [],
    };
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    let releaseCleanup!: () => void;
    const cleanupPending = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const repository = new InMemoryConversationRepository([conversation]);
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: () => crypto.randomUUID(),
      runtime: {
        async completeTurn(input) {
          runtimeStarted();
          return new Promise((resolve) => {
            input.signal?.addEventListener(
              'abort',
              () =>
                resolve({
                  kind: 'interrupted',
                  continuationReference: 'exact-existing-reference',
                }),
              { once: true },
            );
          });
        },
        async deleteSession() {
          await cleanupPending;
          return { kind: 'deleted' };
        },
      },
    });
    await renderWithDoc(
      <PersistedHarness
        application={application}
        initialTasks={[conversationToAiTask(conversation)]}
        selectedConversationId={conversation.id}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Complete text prompt' }),
    );
    await started;
    await user.click(
      screen.getByRole('button', { name: 'Delete persisted task' }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Persisted view').textContent).toBe(
        'tokens',
      );
    });
    await expect(application.read(conversation.id)).resolves.toBeNull();
    expect(screen.getByLabelText('Persisted task ids').textContent).toBe('');
    releaseCleanup();
    await Promise.resolve();
    expect(screen.getByLabelText('Persisted task ids').textContent).toBe('');
  });

  it('completes text chat once and restores the assistant message after remount', async () => {
    const repository = new InMemoryConversationRepository();
    let runtimeCalls = 0;
    const createApplication = () =>
      createConversationApplication(repository, {
        now: () => 300,
        generateId: () => crypto.randomUUID(),
        runtime: {
          async completeTurn() {
            runtimeCalls += 1;
            return {
              kind: 'completed',
              continuationReference: 'opaque-reference',
              parts: [
                {
                  kind: 'text',
                  phase: 'final',
                  text: 'Restored assistant answer',
                },
              ],
            };
          },
        },
      });
    const application = createApplication();
    const mounted = await renderWithDoc(
      <PersistedHarness application={application} initialTasks={[]} />,
    );
    const { user } = mounted;
    await user.click(
      screen.getByRole('button', { name: 'New persisted task' }),
    );
    const conversationId =
      screen.getByLabelText('Persisted task id').textContent!;

    await user.click(
      screen.getByRole('button', { name: 'Complete text prompt' }),
    );
    await waitFor(() => {
      expect(
        screen.getByLabelText('Persisted latest message').textContent,
      ).toBe('Restored assistant answer');
    });
    expect(runtimeCalls).toBe(1);

    mounted.unmount();
    const reopened = await createApplication().read(conversationId);
    await renderWithDoc(
      <PersistedHarness
        application={createApplication()}
        initialTasks={[conversationToAiTask(reopened!)]}
        selectedConversationId={conversationId}
      />,
    );
    expect(screen.getByLabelText('Persisted latest message').textContent).toBe(
      'Restored assistant answer',
    );
    expect(runtimeCalls).toBe(1);
  });

  it('observes a turn that completes after the editor remounts', async () => {
    const user = userEvent.setup();
    const conversation: Conversation = {
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Background completion',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 1,
      lifecycle: 'active',
      continuationReference: 'opaque-reference',
      turns: [],
    };
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    let releaseRuntime!: () => void;
    const runtimePending = new Promise<void>((resolve) => {
      releaseRuntime = resolve;
    });
    const application = createConversationApplication(
      new InMemoryConversationRepository([conversation]),
      {
        now: () => 300,
        generateId: () => crypto.randomUUID(),
        runtime: {
          async completeTurn() {
            runtimeStarted();
            await runtimePending;
            return {
              kind: 'completed',
              continuationReference: 'opaque-reference',
              parts: [
                {
                  kind: 'text',
                  phase: 'final',
                  text: 'Completed while this editor was reopened',
                },
              ],
            };
          },
        },
      },
    );

    await renderWithDoc(
      <RemountingPersistedHarness
        application={application}
        conversation={conversation}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Complete text prompt' }),
    );
    await started;
    await user.click(screen.getByRole('button', { name: 'Leave editor' }));
    await user.click(screen.getByRole('button', { name: 'Reopen editor' }));

    expect(screen.getByLabelText('Persisted latest message').textContent).toBe(
      'Text chat prompt',
    );
    releaseRuntime();

    await waitFor(() => {
      expect(
        screen.getByLabelText('Persisted latest message').textContent,
      ).toBe('Completed while this editor was reopened');
    });
  });
});
