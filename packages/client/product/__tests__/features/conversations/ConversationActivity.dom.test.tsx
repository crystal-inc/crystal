import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import {
  ConversationProvider,
  conversationToAiTask,
  createConversationApplication,
  InMemoryConversationRepository,
  useConversations,
  useEditorConversationPersistence,
  type Conversation,
} from '@/features/conversations';
import { renderWithDoc } from '../../_test-utils';

const OLDER: Conversation = {
  version: 1,
  id: 'older-chat',
  workspaceId: 'workspace-1',
  title: 'Older chat',
  selectedModel: 'model-1',
  createdAt: 1,
  lastActivityAt: 10,
  lifecycle: 'active',
  continuationReference: 'older-reference',
  turns: [],
};

const CURRENT: Conversation = {
  ...OLDER,
  id: 'current-chat',
  title: 'Current chat',
  createdAt: 2,
  lastActivityAt: 20,
  continuationReference: 'current-reference',
};

function ActivityHarness({ olderTask }: { olderTask: AiTask }) {
  const conversations = useConversations();
  const [selectedConversationId, setSelectedConversationId] =
    useState('older-chat');
  const persistence = useEditorConversationPersistence({
    workspaceId: 'workspace-1',
    canvasTargetId: 'page-1',
    initialTasks: [olderTask, conversationToAiTask(CURRENT)],
    selectedConversationId,
  });

  return (
    <>
      <output aria-label='Selected conversation'>
        {selectedConversationId}
      </output>
      <ol aria-label='Conversation activity order'>
        {conversations.data?.map((conversation) => (
          <li key={conversation.id}>{conversation.title}</li>
        ))}
      </ol>
      <button
        type='button'
        onClick={() => {
          void persistence.sendMessage(olderTask, 'Accepted in the background');
          setSelectedConversationId('current-chat');
        }}
      >
        Send and view another chat
      </button>
      <button
        type='button'
        onClick={() =>
          void persistence.sendMessage(
            conversationToAiTask(CURRENT),
            'Finish the selected chat first',
          )
        }
      >
        Complete selected chat
      </button>
    </>
  );
}

function ConversationOrder() {
  const conversations = useConversations();
  return (
    <ol aria-label='Conversation activity order'>
      {conversations.data?.map((conversation) => (
        <li key={conversation.id}>{conversation.title}</li>
      ))}
    </ol>
  );
}

function PreloadWriteHarness({ olderTask }: { olderTask: AiTask }) {
  const [showHistory, setShowHistory] = useState(false);
  const persistence = useEditorConversationPersistence({
    workspaceId: 'workspace-1',
    canvasTargetId: 'page-1',
    initialTasks: [olderTask],
    selectedConversationId: 'older-chat',
  });
  return (
    <>
      <button
        type='button'
        onClick={async () => {
          await persistence.sendMessage(olderTask, 'Write before listing');
          setShowHistory(true);
        }}
      >
        Write before history mounts
      </button>
      {showHistory ? <ConversationOrder /> : null}
    </>
  );
}

function DeleteHistoryHarness({ task }: { task: AiTask }) {
  const conversations = useConversations();
  const persistence = useEditorConversationPersistence({
    workspaceId: 'workspace-1',
    canvasTargetId: 'page-1',
    initialTasks: [task, conversationToAiTask(CURRENT)],
    selectedConversationId: task.id,
  });
  return (
    <>
      <ol aria-label='Conversation activity order'>
        {conversations.data?.map((conversation) => (
          <li key={conversation.id}>{conversation.title}</li>
        ))}
      </ol>
      <button
        type='button'
        onClick={() => void persistence.delete(task.id, () => undefined)}
      >
        Delete older chat
      </button>
    </>
  );
}

function ActiveDeleteHistoryHarness({ task }: { task: AiTask }) {
  const conversations = useConversations();
  const persistence = useEditorConversationPersistence({
    workspaceId: 'workspace-1',
    canvasTargetId: 'page-1',
    initialTasks: [task, conversationToAiTask(CURRENT)],
    selectedConversationId: task.id,
  });
  return (
    <>
      <ol aria-label='Conversation activity order'>
        {conversations.data?.map((conversation) => (
          <li key={conversation.id}>{conversation.title}</li>
        ))}
      </ol>
      <button
        type='button'
        onClick={() => void persistence.sendMessage(task, 'Active prompt')}
      >
        Start active chat
      </button>
      <button
        type='button'
        onClick={() => void persistence.delete(task.id, () => undefined)}
      >
        Delete active chat
      </button>
    </>
  );
}

function ActiveInputCacheRaceHarness({ task }: { task: AiTask }) {
  const conversations = useConversations();
  const [activeFinished, setActiveFinished] = useState(false);
  const persistence = useEditorConversationPersistence({
    workspaceId: 'workspace-1',
    canvasTargetId: 'page-1',
    initialTasks: [task],
    selectedConversationId: task.id,
  });
  return (
    <>
      <output aria-label='Latest turn status'>
        {conversations.data?.[0]?.turns.at(-1)?.status ?? 'missing'}
      </output>
      <output aria-label='Active input status'>
        {activeFinished ? 'finished' : 'pending'}
      </output>
      <button
        type='button'
        onClick={() => void persistence.sendMessage(task, 'Start turn')}
      >
        Start durable turn
      </button>
      <button
        type='button'
        onClick={() => {
          void persistence.sendMessage(task, 'Steer turn').then(() => {
            setActiveFinished(true);
          });
        }}
      >
        Send active input
      </button>
    </>
  );
}

afterEach(cleanup);

describe('conversation activity UI cache', () => {
  it('never lets a late active-input acknowledgement replace terminal cache truth', async () => {
    const stored = new InMemoryConversationRepository([OLDER]);
    let releaseDurable!: () => void;
    const durablePending = new Promise<void>((resolve) => {
      releaseDurable = resolve;
    });
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    let markTerminalPersisted!: () => void;
    const terminalPersisted = new Promise<void>((resolve) => {
      markTerminalPersisted = resolve;
    });
    const repository = {
      create: (conversation: Conversation) => stored.create(conversation),
      read: (conversationId: string) => stored.read(conversationId),
      list: () => stored.list(),
      async replace(conversation: Conversation) {
        await stored.replace(conversation);
        if (conversation.turns.at(-1)?.status === 'completed') {
          markTerminalPersisted();
        }
      },
      delete: (conversationId: string) => stored.delete(conversationId),
    };
    const application = createConversationApplication(repository, {
      now: () => 30,
      generateId: () => crypto.randomUUID(),
      runtime: {
        async completeTurn(input) {
          input.onAgentRunEvent?.({
            kind: 'run.opened',
            runId: 'run-1',
            rootNodeId: 'root-1',
          });
          input.onAgentRunEvent?.({
            kind: 'agent.discovered',
            runId: 'run-1',
            node: {
              id: 'root-1',
              parentId: null,
              label: 'Root',
              status: 'running',
              capabilities: { directInput: true, targetedStop: true },
            },
          });
          runtimeStarted();
          await durablePending;
          return {
            kind: 'completed',
            continuationReference: 'older-reference',
            parts: [{ kind: 'text', phase: 'final', text: 'Completed' }],
          };
        },
        async sendMessage() {
          // The provider acknowledgement arrives after terminal persistence.
          // Do not make a repository read wait on another serialized write.
          releaseDurable();
          await terminalPersisted;
          await new Promise<void>((resolve) => setImmediate(resolve));
          return { kind: 'accepted' };
        },
      },
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    await renderWithDoc(
      <QueryClientProvider client={queryClient}>
        <ConversationProvider
          service={{
            application,
            queryOptions: {
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
              retry: false,
            },
          }}
        >
          <ActiveInputCacheRaceHarness task={conversationToAiTask(OLDER)} />
        </ConversationProvider>
      </QueryClientProvider>,
    );

    await user.click(
      screen.getByRole('button', { name: 'Start durable turn' }),
    );
    await started;
    await user.click(screen.getByRole('button', { name: 'Send active input' }));
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Latest turn status' }).textContent,
      ).toBe('completed'),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Active input status' }).textContent,
      ).toBe('finished'),
    );
    expect(
      screen.getByRole('status', { name: 'Latest turn status' }).textContent,
    ).toBe('completed');
    expect((await stored.read(OLDER.id))?.turns.at(-1)?.entries).toContainEqual(
      expect.objectContaining({ kind: 'user-message', text: 'Steer turn' }),
    );
  });

  it('removes deleted history after local persistence without waiting for native cleanup', async () => {
    let releaseCleanup!: () => void;
    const cleanupPending = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const repository = new InMemoryConversationRepository([OLDER, CURRENT]);
    const application = createConversationApplication(repository, {
      runtime: {
        completeTurn: async () => ({
          kind: 'failed',
          continuationReference: null,
        }),
        async deleteSession() {
          await cleanupPending;
          return { kind: 'deleted' };
        },
      },
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    await renderWithDoc(
      <QueryClientProvider client={queryClient}>
        <ConversationProvider
          service={{
            application,
            queryOptions: {
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
              retry: false,
            },
          }}
        >
          <DeleteHistoryHarness task={conversationToAiTask(OLDER)} />
        </ConversationProvider>
      </QueryClientProvider>,
    );
    const order = await screen.findByRole('list', {
      name: 'Conversation activity order',
    });

    await user.click(screen.getByRole('button', { name: 'Delete older chat' }));

    await waitFor(() => {
      expect(
        within(order)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Current chat']);
    });
    await expect(application.read(OLDER.id)).resolves.toBeNull();
    releaseCleanup();
  });

  it('keeps active deleted history absent after the interrupted turn settles', async () => {
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    let releaseCleanup!: () => void;
    const cleanupPending = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const repository = new InMemoryConversationRepository([OLDER, CURRENT]);
    const application = createConversationApplication(repository, {
      now: () => 30,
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
                  continuationReference: 'older-reference',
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
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    await renderWithDoc(
      <QueryClientProvider client={queryClient}>
        <ConversationProvider
          service={{
            application,
            queryOptions: {
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
              retry: false,
            },
          }}
        >
          <ActiveDeleteHistoryHarness task={conversationToAiTask(OLDER)} />
        </ConversationProvider>
      </QueryClientProvider>,
    );
    const order = await screen.findByRole('list', {
      name: 'Conversation activity order',
    });

    await user.click(screen.getByRole('button', { name: 'Start active chat' }));
    await started;
    await user.click(
      screen.getByRole('button', { name: 'Delete active chat' }),
    );

    await waitFor(() => {
      expect(
        within(order)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Current chat']);
    });
    await expect(application.read(OLDER.id)).resolves.toBeNull();
    releaseCleanup();
    await waitFor(() => {
      expect(
        within(order)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Current chat']);
    });
  });

  it('moves a chat on durable user acceptance before its assistant completes', async () => {
    let finishRuntime!: () => void;
    const runtimePending = new Promise<void>((resolve) => {
      finishRuntime = resolve;
    });
    const repository = new InMemoryConversationRepository([OLDER, CURRENT]);
    const application = createConversationApplication(repository, {
      now: (() => {
        const times = [30, 40, 50, 60];
        return () => times.shift() ?? 70;
      })(),
      generateId: () => crypto.randomUUID(),
      runtime: {
        async completeTurn(input) {
          if (input.text === 'Accepted in the background') {
            await runtimePending;
          }
          return {
            kind: 'completed',
            continuationReference:
              input.continuationReference ?? 'older-reference',
            parts: [{ kind: 'text', phase: 'final', text: 'Completed later' }],
          };
        },
      },
    });
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const user = userEvent.setup();

    await renderWithDoc(
      <QueryClientProvider client={queryClient}>
        <ConversationProvider
          service={{
            application,
            queryOptions: {
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
              retry: false,
            },
          }}
        >
          <ActivityHarness olderTask={conversationToAiTask(OLDER)} />
        </ConversationProvider>
      </QueryClientProvider>,
    );
    const order = await screen.findByRole('list', {
      name: 'Conversation activity order',
    });
    expect(
      (await within(order).findAllByRole('listitem')).map(
        (item) => item.textContent,
      ),
    ).toEqual(['Current chat', 'Older chat']);

    await user.click(
      screen.getByRole('button', { name: 'Send and view another chat' }),
    );

    await waitFor(() => {
      expect(
        within(order)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Older chat', 'Current chat']);
    });
    expect(screen.getByLabelText('Selected conversation').textContent).toBe(
      'current-chat',
    );

    await user.click(
      screen.getByRole('button', { name: 'Complete selected chat' }),
    );
    await waitFor(() => {
      expect(
        within(order)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Current chat', 'Older chat']);
    });

    finishRuntime();
    await waitFor(async () => {
      expect((await application.read('older-chat'))?.turns.at(-1)?.status).toBe(
        'completed',
      );
    });
    await waitFor(() => {
      expect(
        within(order)
          .getAllByRole('listitem')
          .map((item) => item.textContent),
      ).toEqual(['Older chat', 'Current chat']);
    });
    expect(screen.getByLabelText('Selected conversation').textContent).toBe(
      'current-chat',
    );
  });

  it('does not replace an unloaded history cache with one written conversation', async () => {
    const repository = new InMemoryConversationRepository([OLDER, CURRENT]);
    const application = createConversationApplication(repository, {
      now: (() => {
        const times = [30, 40];
        return () => times.shift() ?? 50;
      })(),
      generateId: () => crypto.randomUUID(),
      runtime: {
        async completeTurn() {
          return {
            kind: 'completed',
            continuationReference: 'older-reference',
            parts: [{ kind: 'text', phase: 'final', text: 'Completed' }],
          };
        },
      },
    });
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const user = userEvent.setup();

    await renderWithDoc(
      <QueryClientProvider client={queryClient}>
        <ConversationProvider
          service={{
            application,
            queryOptions: {
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
              retry: false,
            },
          }}
        >
          <PreloadWriteHarness olderTask={conversationToAiTask(OLDER)} />
        </ConversationProvider>
      </QueryClientProvider>,
    );

    await user.click(
      screen.getByRole('button', { name: 'Write before history mounts' }),
    );

    const order = await screen.findByRole('list', {
      name: 'Conversation activity order',
    });
    expect(
      (await within(order).findAllByRole('listitem')).map(
        (item) => item.textContent,
      ),
    ).toEqual(['Older chat', 'Current chat']);
  });
});
