import type { ConversationRuntime } from '@/features/conversations/runtime/ConversationRuntime';
import { afterEach, expect, it, vi } from 'vitest';
import { createConversationApplication } from '@/features/conversations/application/createConversationApplication';
import { InMemoryConversationRepository } from '@/features/conversations/repository/InMemoryConversationRepository';
import type { ConversationRepository } from '@/features/conversations/repository/ConversationRepository';
import { createChatRecovery } from '@/features/editor/ai-chat/chatRecovery';

const prompt = {
  conversationId: 'conversation-1',
  workspaceId: 'workspace-1',
  canvasTargetId: 'page-1',
  selectedModel: 'model-1',
  text: 'Design a simple page',
};
const completed = {
  kind: 'completed' as const,
  continuationReference: 'thread-1',
  parts: [{ kind: 'text' as const, phase: 'final' as const, text: 'Done' }],
};
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}
afterEach(() => vi.unstubAllGlobals());

it('preserves terminal history when rename has already captured the pending aggregate', async () => {
  const repository = new InMemoryConversationRepository();
  const started = deferred();
  const runtimePending = deferred();
  const readCaptured = deferred();
  const renamePending = deferred();
  let blockNextRead = false;
  const proxied: ConversationRepository = {
    create: repository.create.bind(repository),
    replace: repository.replace.bind(repository),
    delete: repository.delete.bind(repository),
    list: repository.list.bind(repository),
    async read(id) {
      const value = await repository.read(id);
      if (blockNextRead) {
        blockNextRead = false;
        readCaptured.resolve();
        await renamePending.promise;
      }
      return value;
    },
  };
  const app = createConversationApplication(proxied, {
    runtime: {
      async completeTurn() {
        started.resolve();
        await runtimePending.promise;
        return completed;
      },
    },
  });
  const first = app.sendMessage(prompt);
  await started.promise;
  blockNextRead = true;
  const rename = app.rename(prompt.conversationId, 'Renamed task');
  await readCaptured.promise;
  runtimePending.resolve();
  // Drain ready promise work. Completion may wait behind rename's write lock;
  // neither operation may require the other's final receipt to release this gate.
  await new Promise<void>((resolve) => setImmediate(resolve));
  renamePending.resolve();
  await Promise.all([first, rename]);
  const final = await repository.read(prompt.conversationId);
  expect({
    title: final?.title,
    status: final?.turns[0]?.status,
    entries: final?.turns[0]?.entries.length,
    reference: final?.continuationReference,
  }).toEqual({
    title: 'Renamed task',
    status: 'completed',
    entries: 2,
    reference: 'thread-1',
  });
});

it.each(['before', 'acceptance', 'read', 'steering'] as const)(
  'refuses active input aborted during %s before admitting provider work',
  async (phase) => {
    const repository = new InMemoryConversationRepository();
    const started = deferred();
    const runtimePending = deferred();
    const blocked = deferred();
    const resume = deferred();
    let blockRead = false;
    const proxied: ConversationRepository = {
      replace: repository.replace.bind(repository),
      delete: repository.delete.bind(repository),
      list: repository.list.bind(repository),
      async create(value) {
        if (phase === 'acceptance') {
          blocked.resolve();
          await resume.promise;
        }
        await repository.create(value);
      },
      async read(id) {
        const value = await repository.read(id);
        if (blockRead) {
          blockRead = false;
          blocked.resolve();
          await resume.promise;
        }
        return value;
      },
    };
    const sendMessage = vi.fn(async () => ({ kind: 'accepted' as const }));
    const app = createConversationApplication(proxied, {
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
              label: 'Codex',
              status: 'running',
              capabilities: { directInput: true, targetedStop: true },
            },
          });
          started.resolve();
          await runtimePending.promise;
          return completed;
        },
        sendMessage,
      },
    });
    const first = app.sendMessage(prompt);
    if (phase === 'acceptance') await blocked.promise;
    else await started.promise;
    const controller = new AbortController();
    if (phase === 'before') controller.abort('cancelled');
    if (phase === 'read') blockRead = true;
    const steerCanvasWork = vi.fn(async () => {
      if (phase === 'steering') {
        blocked.resolve();
        await resume.promise;
      }
      return 'unavailable' as const;
    });
    const followUp = app
      .sendMessage(
        { ...prompt, text: 'Do not send this' },
        {
          signal: controller.signal,
          clientMessageId: 'cancelled-message',
          steerCanvasWork,
        },
      )
      .then(
        () => false,
        () => true,
      );
    if (phase === 'read' || phase === 'steering') await blocked.promise;
    controller.abort('cancelled');
    resume.resolve();
    const rejected = await followUp;
    runtimePending.resolve();
    await first;
    expect({ rejected, sent: sendMessage.mock.calls.length }).toEqual({
      rejected: true,
      sent: 0,
    });
    if (phase !== 'steering') expect(steerCanvasWork).not.toHaveBeenCalled();
    expect(
      (await repository.read(prompt.conversationId))?.turns[0]?.entries.map(
        (entry) => entry.id,
      ),
    ).not.toContain('cancelled-message');
  },
);

it.each(['direct', 'canvas'] as const)(
  'retains an accepted %s input when abort arrives with its receipt',
  async (path) => {
    const started = deferred();
    const runtimePending = deferred();
    const controller = new AbortController();
    const sendMessage = vi.fn(async () => {
      controller.abort();
      return { kind: 'accepted' as const };
    });
    const app = createConversationApplication(
      new InMemoryConversationRepository(),
      {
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
                label: 'Codex',
                status: 'running',
                capabilities: { directInput: true, targetedStop: true },
              },
            });
            started.resolve();
            await runtimePending.promise;
            return completed;
          },
          sendMessage,
        },
      },
    );
    const first = app.sendMessage(prompt);
    await started.promise;
    const receipt = await app.sendMessage(
      { ...prompt, text: 'Accepted instruction' },
      {
        clientMessageId: 'accepted-input',
        signal: controller.signal,
        ...(path === 'canvas'
          ? {
              steerCanvasWork: async () => {
                controller.abort();
                return 'accepted' as const;
              },
            }
          : {}),
      },
    );
    runtimePending.resolve();
    await first;
    expect(receipt.turns[0]?.entries).toContainEqual(
      expect.objectContaining({
        id: 'accepted-input',
        text: 'Accepted instruction',
      }),
    );
    expect(sendMessage).toHaveBeenCalledTimes(path === 'direct' ? 1 : 0);
  },
);

it('reuses the durable initial receipt after completion and a fresh application instance', async () => {
  const repository = new InMemoryConversationRepository();
  const completeTurn = vi.fn(async () => completed);
  const app = createConversationApplication(repository, {
    runtime: { completeTurn },
  });
  const receipt = await app.sendMessage(prompt, {
    clientMessageId: 'client-intent-1',
  });
  const restored = createConversationApplication(repository, {
    runtime: { completeTurn },
  });
  const retry = await restored.sendMessage(prompt, {
    clientMessageId: 'client-intent-1',
  });
  expect(retry).toEqual(receipt);
  expect(retry.turns[0]?.entries[0]?.id).toBe('client-intent-1');
  expect(completeTurn).toHaveBeenCalledTimes(1);
  await expect(
    restored.sendMessage(
      { ...prompt, text: 'Different intent' },
      { clientMessageId: 'client-intent-1' },
    ),
  ).rejects.toThrow('identity already has different content');
  expect(completeTurn).toHaveBeenCalledTimes(1);
});

it('recovery recognizes the initial durable input before its pending notification is removed', async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => {
        saved.set(key, value);
      },
      removeItem: (key: string) => {
        saved.delete(key);
      },
    },
  });
  const task = {
    id: prompt.conversationId,
    title: prompt.text,
    selectedModel: prompt.selectedModel,
    messages: [],
  };
  const recovery = createChatRecovery(prompt.workspaceId);
  recovery.rememberTask(task, true);
  recovery.setPending({
    [task.id]: [{ id: 'client-intent-1', role: 'user', content: prompt.text }],
  });
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime: {
        async completeTurn() {
          return completed;
        },
      },
    },
  );
  const accepted = await app.sendMessage(prompt, {
    clientMessageId: 'client-intent-1',
  });
  const durableTask = {
    ...task,
    messages: accepted.turns.flatMap((turn) =>
      turn.entries
        .filter((entry) => entry.kind === 'user-message')
        .map((entry) => ({
          id: entry.id,
          turnId: turn.id,
          role: 'user' as const,
          content: entry.text,
        })),
    ),
  };
  expect(
    createChatRecovery(prompt.workspaceId, () => [durableTask]).getSnapshot()
      .pending[task.id] ?? [],
  ).toEqual([]);
});

it('retains and deduplicates queued prompt identities through completion and retry', async () => {
  const started = deferred();
  const runtimePending = deferred();
  const queued = deferred();
  const repository = new InMemoryConversationRepository();
  const completeTurn = vi.fn(async () => {
    if (completeTurn.mock.calls.length === 1) {
      started.resolve();
      await runtimePending.promise;
    }
    return completed;
  });
  const app = createConversationApplication(repository, {
    runtime: { completeTurn },
  });
  const first = app.sendMessage(prompt, { clientMessageId: 'initial' });
  await started.promise;
  const followup = { ...prompt, text: 'Second instruction' };
  const options = { clientMessageId: 'queued-input', onQueued: queued.resolve };
  const second = app.sendMessage(followup, options);
  await queued.promise;
  const duplicate = app.sendMessage(followup, options);
  runtimePending.resolve();
  await first;
  const [receipt, repeated] = await Promise.all([second, duplicate]);
  expect(repeated).toEqual(receipt);
  expect(receipt.turns.map((turn) => turn.entries[0]?.id)).toEqual([
    'initial',
    'queued-input',
  ]);
  const restored = createConversationApplication(repository, {
    runtime: { completeTurn },
  });
  expect(await restored.sendMessage(followup, options)).toEqual(receipt);
  expect(completeTurn).toHaveBeenCalledTimes(2);
});

it.each(['direct', 'canvas'] as const)(
  'deduplicates simultaneous %s delivery before the first receipt is persisted',
  async (path) => {
    const started = deferred();
    const runtimePending = deferred();
    const accepting = deferred();
    const receiptPending = deferred();
    const sendMessage = vi.fn(async () => {
      accepting.resolve();
      await receiptPending.promise;
      return { kind: 'accepted' as const };
    });
    const steerCanvasWork = vi.fn(async () => {
      accepting.resolve();
      await receiptPending.promise;
      return 'accepted' as const;
    });
    const app = createConversationApplication(
      new InMemoryConversationRepository(),
      {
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
                label: 'Codex',
                status: 'running',
                capabilities: { directInput: true, targetedStop: true },
              },
            });
            started.resolve();
            await runtimePending.promise;
            return completed;
          },
          sendMessage,
        },
      },
    );
    const first = app.sendMessage(prompt);
    await started.promise;
    const followup = { ...prompt, text: 'One instruction' };
    const options = {
      clientMessageId: 'one-input',
      ...(path === 'canvas' ? { steerCanvasWork } : {}),
    };
    const sending = app.sendMessage(followup, options);
    await accepting.promise;
    const duplicate = app.sendMessage(followup, options);
    receiptPending.resolve();
    const [receipt, repeated] = await Promise.all([sending, duplicate]);
    runtimePending.resolve();
    await first;
    expect(repeated).toEqual(receipt);
    expect(
      receipt.turns[0]?.entries.filter((entry) => entry.id === 'one-input'),
    ).toHaveLength(1);
    expect(
      path === 'canvas' ? steerCanvasWork : sendMessage,
    ).toHaveBeenCalledTimes(1);
  },
);

it('rejects a conflicting pending identity before delivering different content', async () => {
  const started = deferred();
  const runtimePending = deferred();
  const completeTurn = vi.fn(async () => {
    started.resolve();
    await runtimePending.promise;
    return completed;
  });
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    { runtime: { completeTurn } },
  );
  const first = app.sendMessage(prompt, { clientMessageId: 'same-intent' });
  await started.promise;
  const collision = app
    .sendMessage(
      { ...prompt, text: 'Different intent' },
      { clientMessageId: 'same-intent' },
    )
    .then(
      () => null,
      (error: unknown) => error,
    );
  runtimePending.resolve();
  await first;
  expect(await collision).toMatchObject({
    message: 'Conversation input identity already has different content',
  });
  expect(completeTurn).toHaveBeenCalledTimes(1);
});

it('returns the persisted pending receipt after recovery without starting replacement work', async () => {
  const repository = new InMemoryConversationRepository();
  const started = deferred();
  const runtimePending = deferred();
  const app = createConversationApplication(repository, {
    runtime: {
      async completeTurn() {
        started.resolve();
        await runtimePending.promise;
        return completed;
      },
    },
  });
  const first = app.sendMessage(prompt, { clientMessageId: 'initial-pending' });
  await started.promise;
  const accepted = await repository.read(prompt.conversationId);
  const completeTurn = vi.fn(async () => completed);
  const recovered = createConversationApplication(repository, {
    runtime: { completeTurn },
  });
  const receipt = await recovered.sendMessage(prompt, {
    clientMessageId: 'initial-pending',
  });
  runtimePending.resolve();
  await first;
  expect(receipt).toEqual(accepted);
  expect(receipt.turns[0]?.status).toBe('pending');
  expect(receipt.turns[0]?.entries[0]?.id).toBe('initial-pending');
  expect(completeTurn).not.toHaveBeenCalled();
});

it('returns an already accepted initial receipt without waiting for the active turn to finish', async () => {
  const repository = new InMemoryConversationRepository();
  const started = deferred();
  const runtimePending = deferred();
  const app = createConversationApplication(repository, {
    runtime: {
      async completeTurn() {
        started.resolve();
        await runtimePending.promise;
        return completed;
      },
    },
  });
  const options = { clientMessageId: 'initial-pending' };
  const first = app.sendMessage(prompt, options);
  await started.promise;
  const accepted = await repository.read(prompt.conversationId);
  let receivedBeforeCompletion: unknown = null;
  const retry = app.sendMessage(prompt, options).then((receipt) => {
    receivedBeforeCompletion = receipt;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const earlyReceipt = receivedBeforeCompletion;
  runtimePending.resolve();
  await Promise.all([first, retry]);
  expect(earlyReceipt).toEqual(accepted);
});

it.each(['direct', 'canvas'] as const)(
  'retries only history persistence after a positively accepted %s input could not be saved',
  async (path) => {
    const repository = new InMemoryConversationRepository();
    const started = deferred();
    const runtimePending = deferred();
    let rejectNextWrite = false;
    const proxied: ConversationRepository = {
      read: repository.read.bind(repository),
      create: repository.create.bind(repository),
      list: repository.list.bind(repository),
      delete: repository.delete.bind(repository),
      async replace(value) {
        if (rejectNextWrite) {
          rejectNextWrite = false;
          throw new Error('local storage unavailable');
        }
        await repository.replace(value);
      },
    };
    const sendMessage = vi.fn(async () => {
      rejectNextWrite = true;
      return { kind: 'accepted' as const };
    });
    const steerCanvasWork = vi.fn(async () => {
      rejectNextWrite = true;
      return 'accepted' as const;
    });
    const completeTurn = vi.fn<ConversationRuntime['completeTurn']>(
      async (input) => {
        if (completeTurn.mock.calls.length === 1) {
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
              label: 'Codex',
              status: 'running',
              capabilities: { directInput: true, targetedStop: true },
            },
          });
          started.resolve();
          await runtimePending.promise;
        }
        return completed;
      },
    );
    const app = createConversationApplication(proxied, {
      runtime: { completeTurn, sendMessage },
    });
    const first = app.sendMessage(prompt, { clientMessageId: 'initial' });
    await started.promise;
    const followup = { ...prompt, text: 'Update the hero' };
    const options = {
      clientMessageId: 'input-1',
      ...(path === 'canvas' ? { steerCanvasWork } : {}),
    };
    await expect(app.sendMessage(followup, options)).rejects.toThrow(
      'local storage unavailable',
    );
    runtimePending.resolve();
    await first;
    const retry = await app.sendMessage(followup, options);
    expect(completeTurn).toHaveBeenCalledTimes(1);
    expect(
      path === 'canvas' ? steerCanvasWork : sendMessage,
    ).toHaveBeenCalledTimes(1);
    expect(retry.turns).toHaveLength(1);
    expect(retry.turns[0]?.status).toBe('completed');
    expect(retry.continuationReference).toBe('thread-1');
    expect(retry.turns[0]?.entries).toContainEqual(
      expect.objectContaining({
        kind: 'assistant-message',
        parts: completed.parts,
      }),
    );
    expect(retry.turns[0]?.entries).toContainEqual(
      expect.objectContaining({ id: 'input-1', text: followup.text }),
    );
  },
);

it('retains bounded failed acceptance receipts without evicting them and permits persistence retry at capacity', async () => {
  const repository = new InMemoryConversationRepository();
  const started = deferred();
  const runtimePending = deferred();
  let rejectWrites = false;
  const proxied: ConversationRepository = {
    read: repository.read.bind(repository),
    create: repository.create.bind(repository),
    list: repository.list.bind(repository),
    delete: repository.delete.bind(repository),
    async replace(value) {
      if (rejectWrites) throw new Error('local storage unavailable');
      await repository.replace(value);
    },
  };
  const sendMessage = vi.fn(async () => ({ kind: 'accepted' as const }));
  const app = createConversationApplication(proxied, {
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
            label: 'Codex',
            status: 'running',
            capabilities: { directInput: true, targetedStop: true },
          },
        });
        started.resolve();
        await runtimePending.promise;
        return completed;
      },
      sendMessage,
    },
  });
  const first = app.sendMessage(prompt, { clientMessageId: 'initial' });
  await started.promise;
  rejectWrites = true;
  for (let index = 0; index < 255; index++) {
    await expect(
      app.sendMessage(
        { ...prompt, text: `Accepted ${index}` },
        { clientMessageId: `input-${index}` },
      ),
    ).rejects.toThrow('local storage unavailable');
  }
  await expect(
    app.sendMessage(
      { ...prompt, text: 'Over capacity' },
      { clientMessageId: 'overflow' },
    ),
  ).rejects.toThrow('Too many unconfirmed messages');
  await expect(
    app.sendMessage(
      { ...prompt, text: 'Conflicting content' },
      { clientMessageId: 'input-0' },
    ),
  ).rejects.toThrow('identity already has different content');
  expect(sendMessage).toHaveBeenCalledTimes(255);
  rejectWrites = false;
  const recovered = await app.sendMessage(
    { ...prompt, text: 'Accepted 0' },
    { clientMessageId: 'input-0' },
  );
  expect(recovered.turns[0]?.entries).toContainEqual(
    expect.objectContaining({ id: 'input-0' }),
  );
  rejectWrites = true;
  await expect(
    app.sendMessage(
      { ...prompt, text: 'Now admitted' },
      { clientMessageId: 'overflow' },
    ),
  ).rejects.toThrow('local storage unavailable');
  const durableAtCapacity = await app.sendMessage(
    { ...prompt, text: 'Accepted 0' },
    { clientMessageId: 'input-0' },
  );
  expect(durableAtCapacity.turns[0]?.entries).toContainEqual(
    expect.objectContaining({ id: 'input-0' }),
  );
  rejectWrites = false;
  await app.sendMessage(
    { ...prompt, text: 'Now admitted' },
    { clientMessageId: 'overflow' },
  );
  expect(sendMessage).toHaveBeenCalledTimes(256);
  runtimePending.resolve();
  await first;
  await app.delete(prompt.conversationId);
  await Promise.all(
    [0, 1, 2].map((index) =>
      app.sendMessage(
        { ...prompt, conversationId: `after-delete-${index}` },
        { clientMessageId: `next-${index}` },
      ),
    ),
  );
});
