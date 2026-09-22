import { IDBFactory } from 'fake-indexeddb';
import type { CompleteConversationTurnInput } from '@repo/api-contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationApplication } from '@/features/conversations/application/createConversationApplication';
import type { ConversationRuntime } from '@/features/conversations/runtime/ConversationRuntime';
import { createApiConversationRuntime } from '@/features/conversations/runtime/ApiConversationRuntime';
import { InMemoryConversationRepository } from '@/features/conversations/repository/InMemoryConversationRepository';
import { IndexedDbConversationRepository } from '@/features/conversations/repository/IndexedDbConversationRepository';
import type { ConversationRepository } from '@/features/conversations/repository/ConversationRepository';

const FIRST_PROMPT = {
  conversationId: 'conversation-1',
  workspaceId: 'workspace-1',
  canvasTargetId: 'page-1',
  selectedModel: 'model-1',
  text: '  Design a calm onboarding flow with a concise first step.  ',
} as const;

function deterministicApplication(
  repository: InMemoryConversationRepository | IndexedDbConversationRepository,
) {
  const ids = ['turn-1', 'message-1'];
  return createConversationApplication(repository, {
    now: () => 1_725_000_000_000,
    generateId: () => ids.shift() ?? 'unexpected-id',
  });
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));

it('switches idle Codex models while preserving the thread, history and durable selection', async () => {
  const repository = new InMemoryConversationRepository();
  const calls: Parameters<ConversationRuntime['completeTurn']>[0][] = [];
  const app = createConversationApplication(repository, {
    runtime: {
      async completeTurn(input) {
        calls.push(input);
        expect(
          (await repository.read(input.conversationId))?.selectedModel,
        ).toBe(input.selectedModel);
        return {
          kind: 'completed',
          continuationReference: 'codex-thread',
          parts: [{ kind: 'text', phase: 'final', text: 'Done' }],
        };
      },
    },
  });
  await app.sendMessage({ ...FIRST_PROMPT, selectedModel: 'gpt-5.6-luna' });
  const result = await app.sendMessage({
    ...FIRST_PROMPT,
    selectedModel: 'gpt-5.6-sol',
    text: 'Make it blue',
  });
  expect(calls[1]).toMatchObject({
    selectedModel: 'gpt-5.6-sol',
    continuationReference: 'codex-thread',
    text: 'Make it blue',
  });
  expect(result.selectedModel).toBe('gpt-5.6-sol');
  expect(result.turns).toHaveLength(2);
  expect(result.turns.every((turn) => turn.status === 'completed')).toBe(true);
});

it('carries the accepted durable turn identity through the API runtime stream', async () => {
  const inputs: unknown[] = [];
  const complete = vi.fn(async (input: CompleteConversationTurnInput) => {
    inputs.push(input);
    return (async function* () {
      yield {
        kind: 'transcript.upserted' as const,
        runId: 'run-1',
        nodeId: 'root-1',
        turnId: input.turnId,
        phase: 'final' as const,
        item: {
          kind: 'message' as const,
          id: 'assistant-stream-1',
          role: 'assistant' as const,
          content: 'The durable answer',
        },
      };
      yield {
        kind: 'completed' as const,
        continuationReference: 'opaque-reference',
        parts: [
          {
            kind: 'text' as const,
            phase: 'final' as const,
            text: 'The durable answer',
          },
        ],
      };
    })();
  });
  const projected = vi.fn();
  const ids = ['durable-turn-1', 'user-message-1', 'assistant-message-1'];
  const application = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime: createApiConversationRuntime(complete, vi.fn()),
      generateId: () => ids.shift() ?? 'unexpected-id',
      now: () => 100,
    },
  );

  const conversation = await application.sendMessage(FIRST_PROMPT, {
    onAgentRunEvent: projected,
  });

  expect(inputs).toEqual([
    expect.objectContaining({ turnId: 'durable-turn-1' }),
  ]);
  expect(projected).toHaveBeenCalledWith(
    expect.objectContaining({ turnId: 'durable-turn-1' }),
  );
  expect(conversation.turns[0]?.id).toBe('durable-turn-1');
});

it('records caller cancellation as an interrupted durable turn', async () => {
  const controller = new AbortController();
  const runtime: ConversationRuntime = {
    async completeTurn({ signal }) {
      if (!signal) throw new Error('Expected a cancellation signal');
      if (!signal.aborted) {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      }
      throw new Error('transport aborted');
    },
  };
  const ids = ['turn-cancelled', 'user-cancelled'];
  const application = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime,
      generateId: () => ids.shift() ?? 'unexpected-id',
      now: () => 100,
    },
  );

  const cancelled = await application.sendMessage(FIRST_PROMPT, {
    signal: controller.signal,
    onAccepted: () => controller.abort('user-cancelled'),
  });

  expect(cancelled.turns[0]).toMatchObject({
    id: 'turn-cancelled',
    status: 'interrupted',
    error: 'The agent turn was interrupted',
  });
});

describe.each([
  ['in-memory', () => new InMemoryConversationRepository()],
  [
    'IndexedDB',
    () =>
      new IndexedDbConversationRepository({
        databaseName: `crystal-conversation-test-${crypto.randomUUID()}`,
      }),
  ],
] as const)(
  'conversation application with %s repository',
  (_name, createRepository) => {
    it('accepts the first prompt as one durable conversation aggregate', async () => {
      const repository = createRepository();
      const application = deterministicApplication(repository);

      const accepted = await application.acceptFirstPrompt(FIRST_PROMPT);

      expect(accepted).toEqual({
        version: 1,
        id: 'conversation-1',
        workspaceId: 'workspace-1',
        title: 'Design a calm onboarding flow with a concise first step.',
        selectedModel: 'model-1',
        createdAt: 1_725_000_000_000,
        lastActivityAt: 1_725_000_000_000,
        lifecycle: 'active',
        continuationReference: null,
        turns: [
          {
            id: 'turn-1',
            status: 'pending',
            createdAt: 1_725_000_000_000,
            entries: [
              {
                kind: 'user-message',
                id: 'message-1',
                createdAt: 1_725_000_000_000,
                text: 'Design a calm onboarding flow with a concise first step.',
              },
            ],
          },
        ],
      });
      await expect(application.read('conversation-1')).resolves.toEqual(
        accepted,
      );
    });

    it('survives a fresh repository and application instance', async () => {
      const databaseName = `crystal-conversation-reopen-${crypto.randomUUID()}`;
      const firstRepository =
        _name === 'IndexedDB'
          ? new IndexedDbConversationRepository({ databaseName })
          : new InMemoryConversationRepository();
      const first = deterministicApplication(firstRepository);
      const accepted = await first.acceptFirstPrompt(FIRST_PROMPT);

      const freshRepository =
        _name === 'IndexedDB'
          ? new IndexedDbConversationRepository({ databaseName })
          : new InMemoryConversationRepository([accepted]);
      const fresh = deterministicApplication(freshRepository);

      await expect(fresh.list()).resolves.toEqual([accepted]);
      await expect(fresh.read(accepted.id)).resolves.toEqual(accepted);
    });

    it('persists rename without changing activity time', async () => {
      const application = deterministicApplication(createRepository());
      await application.acceptFirstPrompt(FIRST_PROMPT);

      const renamed = await application.rename(
        'conversation-1',
        '  Calm setup  ',
      );

      expect(renamed.title).toBe('Calm setup');
      expect(renamed.lastActivityAt).toBe(1_725_000_000_000);
      await expect(application.read('conversation-1')).resolves.toEqual(
        renamed,
      );
    });

    it('keeps deterministic activity order across reads and title changes', async () => {
      const repository = createRepository();
      await repository.create({
        version: 1,
        id: 'older',
        workspaceId: 'workspace-1',
        title: 'Older',
        selectedModel: 'model-1',
        createdAt: 10,
        lastActivityAt: 20,
        lifecycle: 'active',
        continuationReference: 'older-reference',
        turns: [],
      });
      await repository.create({
        version: 1,
        id: 'newer-b',
        workspaceId: 'workspace-1',
        title: 'Newer B',
        selectedModel: 'model-1',
        createdAt: 30,
        lastActivityAt: 40,
        lifecycle: 'active',
        continuationReference: 'newer-b-reference',
        turns: [],
      });
      await repository.create({
        version: 1,
        id: 'newer-a',
        workspaceId: 'workspace-1',
        title: 'Newer A',
        selectedModel: 'model-1',
        createdAt: 30,
        lastActivityAt: 40,
        lifecycle: 'active',
        continuationReference: 'newer-a-reference',
        turns: [],
      });
      const application = createConversationApplication(repository);

      expect((await application.list()).map(({ id }) => id)).toEqual([
        'newer-a',
        'newer-b',
        'older',
      ]);
      await application.read('older');
      await application.rename('older', 'Cosmetic rename');
      expect((await application.list()).map(({ id }) => id)).toEqual([
        'newer-a',
        'newer-b',
        'older',
      ]);
      expect((await application.read('older'))?.lastActivityAt).toBe(20);
    });

    it('rejects an empty prompt without creating history', async () => {
      const application = deterministicApplication(createRepository());

      await expect(
        application.acceptFirstPrompt({ ...FIRST_PROMPT, text: ' \n\t ' }),
      ).rejects.toThrow('Prompt must contain visible text');
      await expect(application.list()).resolves.toEqual([]);
    });

    it.each([
      ['workspace identifier', { workspaceId: 'w'.repeat(513) }],
      ['model identifier', { selectedModel: 'm'.repeat(129) }],
      ['prompt text', { text: 'p'.repeat(1_000_001) }],
    ])(
      'rejects an oversized %s before creating history',
      async (_label, override) => {
        const application = deterministicApplication(createRepository());

        await expect(
          application.acceptFirstPrompt({ ...FIRST_PROMPT, ...override }),
        ).rejects.toThrow();
        await expect(application.list()).resolves.toEqual([]);
      },
    );

    it('derives a bounded deterministic title from normalized prompt text', async () => {
      const application = deterministicApplication(createRepository());
      const accepted = await application.acceptFirstPrompt({
        ...FIRST_PROMPT,
        text: `  ${'calm '.repeat(20)}ending  `,
      });

      expect(accepted.title).toBe(
        'calm calm calm calm calm calm calm calm calm calm calm calm calm calm…',
      );
      expect(accepted.title.length).toBeLessThanOrEqual(72);
    });

    it('preserves visible multiline prompt text while deriving a single-line title', async () => {
      const application = deterministicApplication(createRepository());
      const accepted = await application.acceptFirstPrompt({
        ...FIRST_PROMPT,
        text: '  First line\n\n  second line  ',
      });

      expect(accepted.title).toBe('First line second line');
      expect(accepted.turns[0]?.entries[0]).toEqual(
        expect.objectContaining({ text: 'First line\n\n  second line' }),
      );
    });
  },
);

describe('durable conversation runtime lifecycle', () => {
  it('rejects transport-invalid text before durable acceptance or runtime work', async () => {
    const repository = new InMemoryConversationRepository();
    const completeTurn = vi.fn<ConversationRuntime['completeTurn']>();
    const application = createConversationApplication(repository, {
      runtime: { completeTurn },
    });

    await expect(
      application.sendMessage({
        ...FIRST_PROMPT,
        text: 'p'.repeat(1_000_001),
      }),
    ).rejects.toThrow();

    expect(completeTurn).not.toHaveBeenCalled();
    await expect(application.list()).resolves.toEqual([]);
  });

  it('removes the local projection before routing exact provider-neutral cleanup data', async () => {
    const databaseName = `crystal-conversation-delete-${crypto.randomUUID()}`;
    const repository = new IndexedDbConversationRepository({ databaseName });
    await repository.create({
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Delete me',
      selectedModel: 'model-1',
      createdAt: 10,
      lastActivityAt: 20,
      lifecycle: 'active',
      continuationReference: 'opaque-reference',
      turns: [],
    });
    let releaseCleanup!: () => void;
    const cleanupPending = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const deleteSession = vi.fn<
      NonNullable<ConversationRuntime['deleteSession']>
    >(async () => {
      await cleanupPending;
      return { kind: 'deleted' };
    });
    const onDeleted = vi.fn();
    const application = createConversationApplication(repository, {
      runtime: {
        completeTurn: async () => ({
          kind: 'failed',
          continuationReference: null,
        }),
        deleteSession,
      },
    });

    const deletion = application.delete('conversation-1', { onDeleted });

    await vi.waitFor(() => expect(deleteSession).toHaveBeenCalledOnce());
    await expect(
      new IndexedDbConversationRepository({ databaseName }).read(
        'conversation-1',
      ),
    ).resolves.toBeNull();
    expect(onDeleted).toHaveBeenCalledOnce();
    expect(deleteSession).toHaveBeenCalledExactlyOnceWith({
      workspaceId: 'workspace-1',
      selectedModel: 'model-1',
      continuationReference: 'opaque-reference',
    });

    releaseCleanup();
    await expect(deletion).resolves.toEqual({ kind: 'deleted' });
  });

  it('keeps local deletion successful when scoped native cleanup is unavailable', async () => {
    const repository = new InMemoryConversationRepository([
      {
        version: 1,
        id: 'conversation-1',
        workspaceId: 'workspace-1',
        title: 'Delete me',
        selectedModel: 'model-1',
        createdAt: 10,
        lastActivityAt: 20,
        lifecycle: 'active',
        continuationReference: 'opaque-reference',
        turns: [],
      },
    ]);
    const application = createConversationApplication(repository, {
      runtime: {
        completeTurn: async () => ({
          kind: 'failed',
          continuationReference: null,
        }),
        async deleteSession() {
          throw new Error('private auth detail');
        },
      },
    });

    await expect(application.delete('conversation-1')).resolves.toEqual({
      kind: 'temporarily-unavailable',
    });
    await expect(application.read('conversation-1')).resolves.toBeNull();
  });

  it('never invents a native deletion target when no continuation was persisted', async () => {
    const repository = new InMemoryConversationRepository([
      {
        version: 1,
        id: 'conversation-1',
        workspaceId: 'workspace-1',
        title: 'Pending chat',
        selectedModel: 'model-1',
        createdAt: 10,
        lastActivityAt: 20,
        lifecycle: 'active',
        continuationReference: null,
        turns: [],
      },
    ]);
    const deleteSession =
      vi.fn<NonNullable<ConversationRuntime['deleteSession']>>();
    const application = createConversationApplication(repository, {
      runtime: {
        completeTurn: async () => ({
          kind: 'failed',
          continuationReference: null,
        }),
        deleteSession,
      },
    });

    await expect(application.delete('conversation-1')).resolves.toEqual({
      kind: 'deleted',
    });
    expect(deleteSession).not.toHaveBeenCalled();
  });

  it('does not invoke native cleanup or remove UI projection when local deletion fails', async () => {
    const conversation = {
      version: 1 as const,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Keep me',
      selectedModel: 'model-1',
      createdAt: 10,
      lastActivityAt: 20,
      lifecycle: 'active' as const,
      continuationReference: 'opaque-reference',
      turns: [],
    };
    const stored = new InMemoryConversationRepository([conversation]);
    const deleteSession =
      vi.fn<NonNullable<ConversationRuntime['deleteSession']>>();
    const onDeleted = vi.fn();
    const application = createConversationApplication(
      {
        create: (value) => stored.create(value),
        read: (id) => stored.read(id),
        list: () => stored.list(),
        replace: (value) => stored.replace(value),
        delete: async () => {
          throw new Error('local persistence failed');
        },
      },
      {
        runtime: {
          completeTurn: async () => ({
            kind: 'failed',
            continuationReference: null,
          }),
          deleteSession,
        },
      },
    );

    await expect(
      application.delete(conversation.id, { onDeleted }),
    ).rejects.toThrow('local persistence failed');
    expect(deleteSession).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    await expect(application.read(conversation.id)).resolves.toEqual(
      conversation,
    );
  });

  it('persists before the first call and resumes with the same opaque reference and only new input', async () => {
    const databaseName = `crystal-conversation-runtime-${crypto.randomUUID()}`;
    const repository = new IndexedDbConversationRepository({ databaseName });
    const calls: Parameters<ConversationRuntime['completeTurn']>[0][] = [];
    const runtime: ConversationRuntime = {
      async completeTurn(input) {
        calls.push(input);
        const persistedBeforeCall = await new IndexedDbConversationRepository({
          databaseName,
        }).read('conversation-1');
        expect(persistedBeforeCall?.turns.at(-1)).toEqual(
          expect.objectContaining({ status: 'pending' }),
        );
        return calls.length === 1
          ? {
              kind: 'completed',
              continuationReference: 'opaque-session-reference',
              parts: [
                {
                  kind: 'text',
                  phase: 'commentary',
                  text: 'I will keep it calm.',
                },
                {
                  kind: 'text',
                  phase: 'final',
                  text: 'The onboarding flow is ready.',
                },
              ],
            }
          : {
              kind: 'completed',
              continuationReference: 'opaque-session-reference',
              parts: [
                {
                  kind: 'text',
                  phase: 'final',
                  text: 'The follow-up is complete.',
                },
              ],
            };
      },
    };
    const ids = [
      'turn-1',
      'user-1',
      'assistant-1',
      'turn-2',
      'user-2',
      'assistant-2',
    ];
    const times = [100, 200, 300, 400];
    const firstApplication = createConversationApplication(repository, {
      runtime,
      generateId: () => ids.shift() ?? 'unexpected-id',
      now: () => times.shift() ?? 500,
    });

    const first = await firstApplication.sendMessage(FIRST_PROMPT);

    expect(calls[0]).toEqual({
      conversationId: 'conversation-1',
      conversationTitle:
        'Design a calm onboarding flow with a concise first step.',
      workspaceId: 'workspace-1',
      canvasTargetId: 'page-1',
      turnId: 'turn-1',
      selectedModel: 'model-1',
      continuationReference: null,
      text: 'Design a calm onboarding flow with a concise first step.',
      signal: expect.any(AbortSignal),
      onAgentRunEvent: expect.any(Function),
    });
    expect(first.continuationReference).toBe('opaque-session-reference');
    expect(first.turns[0]).toEqual(
      expect.objectContaining({
        status: 'completed',
        entries: [
          expect.objectContaining({ kind: 'user-message' }),
          {
            kind: 'assistant-message',
            id: 'assistant-1',
            createdAt: 200,
            parts: [
              {
                kind: 'text',
                phase: 'commentary',
                text: 'I will keep it calm.',
              },
              {
                kind: 'text',
                phase: 'final',
                text: 'The onboarding flow is ready.',
              },
            ],
          },
        ],
      }),
    );

    const freshApplication = createConversationApplication(
      new IndexedDbConversationRepository({ databaseName }),
      {
        runtime,
        generateId: () => ids.shift() ?? 'unexpected-id',
        now: () => times.shift() ?? 500,
      },
    );
    await expect(freshApplication.read('conversation-1')).resolves.toEqual(
      first,
    );

    const resumed = await freshApplication.sendMessage({
      ...FIRST_PROMPT,
      text: 'Make the final step even shorter.',
    });

    expect(calls[1]).toEqual({
      conversationId: 'conversation-1',
      conversationTitle:
        'Design a calm onboarding flow with a concise first step.',
      workspaceId: 'workspace-1',
      canvasTargetId: 'page-1',
      turnId: 'turn-2',
      selectedModel: 'model-1',
      continuationReference: 'opaque-session-reference',
      text: 'Make the final step even shorter.',
      signal: expect.any(AbortSignal),
      onAgentRunEvent: expect.any(Function),
    });
    expect(calls[1]).not.toHaveProperty('messages');
    expect(resumed.turns).toHaveLength(2);
    expect(resumed.turns[1]).toEqual(
      expect.objectContaining({
        status: 'completed',
        entries: [
          expect.objectContaining({
            kind: 'user-message',
            text: 'Make the final step even shorter.',
          }),
          expect.objectContaining({
            kind: 'assistant-message',
            parts: [
              {
                kind: 'text',
                phase: 'final',
                text: 'The follow-up is complete.',
              },
            ],
          }),
        ],
      }),
    );
    await expect(
      new IndexedDbConversationRepository({ databaseName }).read(
        'conversation-1',
      ),
    ).resolves.toEqual(resumed);
  });

  it('does not reclassify or retry a terminal persistence failure after provider work', async () => {
    const stored = new InMemoryConversationRepository();
    let terminalWriteAttempts = 0;
    const repository: ConversationRepository = {
      create: (conversation) => stored.create(conversation),
      read: (conversationId) => stored.read(conversationId),
      list: () => stored.list(),
      async replace() {
        terminalWriteAttempts += 1;
        throw new Error('terminal storage failure');
      },
      delete: (conversationId) => stored.delete(conversationId),
    };
    let runtimeCalls = 0;
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          runtimeCalls += 1;
          return {
            kind: 'completed',
            continuationReference: 'opaque-reference',
            parts: [{ kind: 'text', phase: 'final', text: 'Visible answer' }],
          };
        },
      },
    });

    await expect(application.sendMessage(FIRST_PROMPT)).rejects.toThrow(
      'terminal storage failure',
    );

    expect(runtimeCalls).toBe(1);
    expect(terminalWriteAttempts).toBe(1);
    await expect(stored.read('conversation-1')).resolves.toEqual(
      expect.objectContaining({
        continuationReference: null,
        turns: [expect.objectContaining({ status: 'pending' })],
      }),
    );
  });

  it('merges the terminal result into the latest aggregate without overwriting a concurrent rename', async () => {
    const repository = new InMemoryConversationRepository();
    let finishRuntime!: () => void;
    const runtimePending = new Promise<void>((resolve) => {
      finishRuntime = resolve;
    });
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          await runtimePending;
          return {
            kind: 'completed',
            continuationReference: 'opaque-reference',
            parts: [{ kind: 'text', phase: 'final', text: 'Visible answer' }],
          };
        },
      },
    });
    const submission = application.sendMessage(FIRST_PROMPT);
    await vi.waitFor(async () => {
      expect((await repository.read('conversation-1'))?.turns[0]?.status).toBe(
        'pending',
      );
    });

    await application.rename('conversation-1', 'Renamed while running');
    finishRuntime();

    await expect(submission).resolves.toEqual(
      expect.objectContaining({
        title: 'Renamed while running',
        turns: [expect.objectContaining({ status: 'completed' })],
      }),
    );
    await expect(repository.read('conversation-1')).resolves.toEqual(
      expect.objectContaining({ title: 'Renamed while running' }),
    );
  });

  it('does not invoke the runtime when accepting the pending turn fails to persist', async () => {
    let runtimeCalls = 0;
    const application = createConversationApplication(
      {
        async create() {
          throw new Error('conversation storage unavailable');
        },
        async read() {
          return null;
        },
        async list() {
          return [];
        },
        async replace() {
          throw new Error('unexpected replace');
        },
        async delete() {
          throw new Error('unexpected delete');
        },
      },
      {
        runtime: {
          async completeTurn() {
            runtimeCalls += 1;
            throw new Error('must not run');
          },
        },
      },
    );

    await expect(application.sendMessage(FIRST_PROMPT)).rejects.toThrow(
      'conversation storage unavailable',
    );
    expect(runtimeCalls).toBe(0);
  });

  it('keeps a sanitized failed first turn readable and refuses replacement without a continuation', async () => {
    const repository = new InMemoryConversationRepository();
    let runtimeCalls = 0;
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          runtimeCalls += 1;
          return { kind: 'failed', continuationReference: null };
        },
      },
    });

    const failed = await application.sendMessage(FIRST_PROMPT);

    expect(failed.turns[0]).toEqual(
      expect.objectContaining({
        status: 'failed',
        error: 'The agent could not complete this turn',
        entries: [expect.objectContaining({ kind: 'user-message' })],
      }),
    );
    expect(JSON.stringify(failed)).not.toContain('provider');
    await expect(
      application.sendMessage({ ...FIRST_PROMPT, text: 'Try again' }),
    ).rejects.toThrow('Conversation continuation is unavailable');
    expect(runtimeCalls).toBe(1);
  });

  it('records an interrupted provider turn as an honest terminal state', async () => {
    const application = createConversationApplication(
      new InMemoryConversationRepository(),
      {
        now: () => 100,
        generateId: () => `id-${crypto.randomUUID()}`,
        runtime: {
          async completeTurn() {
            return {
              kind: 'interrupted',
              continuationReference: 'opaque-reference',
            };
          },
        },
      },
    );

    const interrupted = await application.sendMessage(FIRST_PROMPT);

    expect(interrupted.turns[0]).toEqual(
      expect.objectContaining({
        status: 'interrupted',
        error: 'The agent turn was interrupted',
      }),
    );
    expect(interrupted.lastActivityAt).toBe(100);
  });

  it('keeps transient runtime unavailability retryable when native continuity still exists', async () => {
    const repository = new InMemoryConversationRepository([
      {
        version: 1,
        id: 'conversation-1',
        workspaceId: 'workspace-1',
        title: 'Existing chat',
        selectedModel: 'model-1',
        createdAt: 10,
        lastActivityAt: 20,
        lifecycle: 'active',
        continuationReference: 'opaque-reference',
        turns: [],
      },
    ]);
    let runtimeCalls = 0;
    const application = createConversationApplication(repository, {
      now: (() => {
        const times = [30, 40, 50, 60];
        return () => times.shift() ?? 70;
      })(),
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          runtimeCalls += 1;
          return runtimeCalls === 1
            ? {
                kind: 'unavailable',
                continuationReference: 'opaque-reference',
              }
            : {
                kind: 'completed',
                continuationReference: 'opaque-reference',
                parts: [
                  { kind: 'text', phase: 'final', text: 'Available again' },
                ],
              };
        },
      },
    });

    const unavailable = await application.sendMessage({
      ...FIRST_PROMPT,
      text: 'Try while logged out',
    });
    expect(unavailable.lifecycle).toBe('active');
    expect(unavailable.lastActivityAt).toBe(30);
    expect(unavailable.turns.at(-1)).toEqual(
      expect.objectContaining({
        status: 'failed',
        error: 'The agent is currently unavailable',
      }),
    );

    await expect(
      application.sendMessage({ ...FIRST_PROMPT, text: 'Try after login' }),
    ).resolves.toEqual(
      expect.objectContaining({
        lifecycle: 'active',
        turns: expect.arrayContaining([
          expect.objectContaining({ status: 'completed' }),
        ]),
      }),
    );
    expect(runtimeCalls).toBe(2);
  });

  it('keeps a first-turn unavailable result readable without inventing later continuity', async () => {
    let runtimeCalls = 0;
    const application = createConversationApplication(
      new InMemoryConversationRepository(),
      {
        now: () => 100,
        generateId: () => `id-${crypto.randomUUID()}`,
        runtime: {
          async completeTurn() {
            runtimeCalls += 1;
            return { kind: 'unavailable', continuationReference: null };
          },
        },
      },
    );

    const unavailable = await application.sendMessage(FIRST_PROMPT);

    expect(unavailable).toEqual(
      expect.objectContaining({
        lifecycle: 'unavailable',
        continuationReference: null,
        turns: [
          expect.objectContaining({
            status: 'failed',
            error: 'The agent is currently unavailable',
          }),
        ],
      }),
    );
    await expect(application.read('conversation-1')).resolves.toEqual(
      unavailable,
    );
    await expect(
      application.sendMessage({ ...FIRST_PROMPT, text: 'Do not recreate it' }),
    ).rejects.toThrow('Conversation continuation is unavailable');
    expect(runtimeCalls).toBe(1);
  });

  it('keeps a missing native continuation readable and permanently blocks recreation', async () => {
    const repository = new InMemoryConversationRepository([
      {
        version: 1,
        id: 'conversation-1',
        workspaceId: 'workspace-1',
        title: 'Existing chat',
        selectedModel: 'model-1',
        createdAt: 10,
        lastActivityAt: 20,
        lifecycle: 'active',
        continuationReference: 'missing-reference',
        turns: [],
      },
    ]);
    let runtimeCalls = 0;
    const application = createConversationApplication(repository, {
      now: () => 30,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          runtimeCalls += 1;
          return {
            kind: 'continuation-unavailable',
            continuationReference: 'missing-reference',
          };
        },
      },
    });

    const unavailable = await application.sendMessage({
      ...FIRST_PROMPT,
      text: 'Do not replay this',
    });
    expect(unavailable).toEqual(
      expect.objectContaining({
        lifecycle: 'unavailable',
        continuationReference: 'missing-reference',
        turns: [
          expect.objectContaining({
            status: 'failed',
            error: 'The native conversation is unavailable',
          }),
        ],
      }),
    );
    await expect(application.read('conversation-1')).resolves.toEqual(
      unavailable,
    );
    await expect(
      application.sendMessage({ ...FIRST_PROMPT, text: 'Never recreate it' }),
    ).rejects.toThrow('Conversation continuation is unavailable');
    expect(runtimeCalls).toBe(1);
  });

  it('records an uncertain runtime boundary once and never replays it automatically', async () => {
    const repository = new InMemoryConversationRepository();
    let runtimeCalls = 0;
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          runtimeCalls += 1;
          throw new Error('connection disappeared after provider acceptance');
        },
      },
    });

    const uncertain = await application.sendMessage(FIRST_PROMPT);

    expect(uncertain.turns[0]).toEqual(
      expect.objectContaining({
        status: 'unknown',
        error: 'Crystal could not confirm how this turn ended',
      }),
    );
    expect(runtimeCalls).toBe(1);
    await Promise.resolve();
    expect(runtimeCalls).toBe(1);
    await expect(
      application.sendMessage({ ...FIRST_PROMPT, text: 'Do not replay it' }),
    ).rejects.toThrow('Conversation already has a nonterminal turn');
    expect(runtimeCalls).toBe(1);
  });

  it.each(['before', 'after'] as const)('persists accepted direct input once when the turn finishes %s its receipt', async (completion) => {
    let markRuntimeStarted!: () => void;
    const runtimeStarted = new Promise<void>((resolve) => {
      markRuntimeStarted = resolve;
    });
    let releaseRuntime!: () => void;
    const runtimePending = new Promise<void>((resolve) => {
      releaseRuntime = resolve;
    });
    let runtimeCalls = 0;
    let acceptActiveMessage!: () => void;
    const activeMessagePending = new Promise<void>((resolve) => {
      acceptActiveMessage = resolve;
    });
    const sendMessage = vi.fn<NonNullable<ConversationRuntime['sendMessage']>>(
      async () => {
        await activeMessagePending;
        return { kind: 'accepted' };
      },
    );
    const repository = new InMemoryConversationRepository();
    const application = createConversationApplication(
      repository,
      {
        now: () => 100,
        generateId: () => `id-${crypto.randomUUID()}`,
        runtime: {
          async completeTurn(input) {
            runtimeCalls += 1;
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
            markRuntimeStarted();
            await runtimePending;
            return {
              kind: 'completed',
              continuationReference: 'opaque-reference',
              parts: [{ kind: 'text', phase: 'final', text: 'Answer' }],
            };
          },
          sendMessage,
        },
      },
    );
    const first = application.sendMessage(FIRST_PROMPT);
    await runtimeStarted;

    const message = {
      ...FIRST_PROMPT,
      text: 'First fix the tests',
    };
    const options = { clientMessageId: 'steering-1' };
    const steered = application.sendMessage(message, options);
    const duplicate = application.sendMessage(message, options);

    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    if (completion === 'before') {
      releaseRuntime();
      await first;
    }
    acceptActiveMessage();
    await Promise.all([steered, duplicate]);
    if (completion === 'after') {
      releaseRuntime();
      await first;
    }

    expect(sendMessage).toHaveBeenCalledWith({
      runId: 'run-1',
      nodeId: 'root-1',
      clientMessageId: 'steering-1',
      text: 'First fix the tests',
    });
    const persisted = await repository.read(FIRST_PROMPT.conversationId);
    expect(persisted?.turns).toEqual([
      expect.objectContaining({ status: 'completed' }),
    ]);
    expect(persisted?.turns[0]?.entries.filter((entry) => entry.kind === 'user-message')).toEqual([
      expect.objectContaining({ text: FIRST_PROMPT.text.trim() }),
      expect.objectContaining({ id: 'steering-1', text: message.text }),
    ]);
    expect(persisted?.turns[0]?.entries.filter((entry) => entry.kind === 'assistant-message')).toHaveLength(1);
    await expect(application.sendMessage(message, options)).resolves.toEqual(persisted);
    expect(runtimeCalls).toBe(1);
  });

  it('deletes immediately, aborts active work, and cleans an exact continuation observed during interruption', async () => {
    const databaseName = `crystal-active-delete-${crypto.randomUUID()}`;
    const repository = new IndexedDbConversationRepository({ databaseName });
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    let observedSignal: AbortSignal | undefined;
    let releaseCleanup!: () => void;
    const cleanupPending = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const deleteSession = vi.fn<
      NonNullable<ConversationRuntime['deleteSession']>
    >(async () => {
      await cleanupPending;
      return { kind: 'deleted' };
    });
    const onDeleted = vi.fn();
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn(input) {
          observedSignal = input.signal;
          runtimeStarted();
          return new Promise((resolve) => {
            input.signal?.addEventListener(
              'abort',
              () =>
                resolve({
                  kind: 'interrupted',
                  continuationReference: 'new-provider-reference',
                }),
              { once: true },
            );
          });
        },
        deleteSession,
      },
    });
    const submission = application.sendMessage(FIRST_PROMPT);
    await started;

    const deletion = application.delete(FIRST_PROMPT.conversationId, {
      onDeleted,
    });

    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
    expect(observedSignal?.aborted).toBe(true);
    await expect(
      new IndexedDbConversationRepository({ databaseName }).read(
        FIRST_PROMPT.conversationId,
      ),
    ).resolves.toBeNull();
    await vi.waitFor(() => expect(deleteSession).toHaveBeenCalledOnce());
    await expect(submission).resolves.toEqual(
      expect.objectContaining({
        continuationReference: 'new-provider-reference',
      }),
    );
    expect(deleteSession).toHaveBeenCalledExactlyOnceWith({
      workspaceId: FIRST_PROMPT.workspaceId,
      selectedModel: FIRST_PROMPT.selectedModel,
      continuationReference: 'new-provider-reference',
    });
    releaseCleanup();
    await expect(deletion).resolves.toEqual({ kind: 'deleted' });
  });

  it('never invents a first-session cleanup target when transport abort hides the native reference', async () => {
    let runtimeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      runtimeStarted = resolve;
    });
    const deleteSession =
      vi.fn<NonNullable<ConversationRuntime['deleteSession']>>();
    const application = createConversationApplication(
      new InMemoryConversationRepository(),
      {
        now: () => 100,
        generateId: () => `id-${crypto.randomUUID()}`,
        runtime: {
          async completeTurn(input) {
            runtimeStarted();
            return new Promise((_resolve, reject) => {
              input.signal?.addEventListener(
                'abort',
                () => reject(new DOMException('Aborted', 'AbortError')),
                { once: true },
              );
            });
          },
          deleteSession,
        },
      },
    );
    const submission = application.sendMessage(FIRST_PROMPT);
    await started;

    await expect(
      application.delete(FIRST_PROMPT.conversationId),
    ).resolves.toEqual({ kind: 'deleted' });
    await expect(submission).resolves.toEqual(
      expect.objectContaining({
        continuationReference: null,
      }),
    );
    expect(deleteSession).not.toHaveBeenCalled();
    await expect(
      application.read(FIRST_PROMPT.conversationId),
    ).resolves.toBeNull();
  });

  it('waits only for first durable acceptance when delete wins the create race', async () => {
    const stored = new InMemoryConversationRepository();
    let createStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      createStarted = resolve;
    });
    let releaseCreate!: () => void;
    const createPending = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    const repository: ConversationRepository = {
      async create(conversation) {
        createStarted();
        await createPending;
        await stored.create(conversation);
      },
      read: (id) => stored.read(id),
      list: () => stored.list(),
      replace: (conversation) => stored.replace(conversation),
      delete: (id) => stored.delete(id),
    };
    const application = createConversationApplication(repository, {
      now: () => 100,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn(input) {
          return new Promise((_resolve, reject) => {
            input.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true },
            );
          });
        },
      },
    });
    const submission = application.sendMessage(FIRST_PROMPT);
    await started;

    const deletion = application.delete(FIRST_PROMPT.conversationId);
    releaseCreate();

    await expect(deletion).resolves.toEqual({ kind: 'deleted' });
    await expect(submission).resolves.toEqual(
      expect.objectContaining({
        continuationReference: null,
      }),
    );
    await expect(
      application.read(FIRST_PROMPT.conversationId),
    ).resolves.toBeNull();
  });

  it('publishes the durably accepted prompt before the provider completes', async () => {
    const repository = new InMemoryConversationRepository([
      {
        version: 1,
        id: 'conversation-1',
        workspaceId: 'workspace-1',
        title: 'Older chat',
        selectedModel: 'model-1',
        createdAt: 1,
        lastActivityAt: 10,
        lifecycle: 'active',
        continuationReference: 'reference-1',
        turns: [],
      },
      {
        version: 1,
        id: 'conversation-2',
        workspaceId: 'workspace-1',
        title: 'Current chat',
        selectedModel: 'model-1',
        createdAt: 2,
        lastActivityAt: 20,
        lifecycle: 'active',
        continuationReference: 'reference-2',
        turns: [],
      },
    ]);
    let finishRuntime!: () => void;
    const runtimePending = new Promise<void>((resolve) => {
      finishRuntime = resolve;
    });
    const acceptedConversationIds: string[] = [];
    const application = createConversationApplication(repository, {
      now: (() => {
        const times = [30, 40];
        return () => times.shift() ?? 50;
      })(),
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          await runtimePending;
          return {
            kind: 'completed',
            continuationReference: 'reference-1',
            parts: [{ kind: 'text', phase: 'final', text: 'Finished later' }],
          };
        },
      },
    });

    const submission = application.sendMessage(
      { ...FIRST_PROMPT, text: 'Move this chat now' },
      {
        onAccepted: (accepted) => {
          acceptedConversationIds.push(accepted.id);
        },
      },
    );
    await vi.waitFor(() =>
      expect(acceptedConversationIds).toEqual(['conversation-1']),
    );

    await expect(application.list()).resolves.toEqual([
      expect.objectContaining({ id: 'conversation-1' }),
      expect.objectContaining({ id: 'conversation-2' }),
    ]);
    await expect(application.read('conversation-1')).resolves.toEqual(
      expect.objectContaining({
        lastActivityAt: 30,
        turns: [expect.objectContaining({ status: 'pending' })],
      }),
    );

    finishRuntime();
    await submission;
    await expect(application.list()).resolves.toEqual([
      expect.objectContaining({ id: 'conversation-1', lastActivityAt: 40 }),
      expect.objectContaining({ id: 'conversation-2', lastActivityAt: 20 }),
    ]);
  });

  it('does not let an accepted-turn observer control the provider lifecycle', async () => {
    let runtimeCalls = 0;
    const application = createConversationApplication(
      new InMemoryConversationRepository(),
      {
        now: (() => {
          const times = [100, 200];
          return () => times.shift() ?? 300;
        })(),
        generateId: () => `id-${crypto.randomUUID()}`,
        runtime: {
          async completeTurn() {
            runtimeCalls += 1;
            return {
              kind: 'completed',
              continuationReference: 'opaque-reference',
              parts: [
                { kind: 'text', phase: 'final', text: 'Still completed' },
              ],
            };
          },
        },
      },
    );

    await expect(
      application.sendMessage(FIRST_PROMPT, {
        onAccepted: () => {
          throw new Error('UI cache observer failed');
        },
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        lastActivityAt: 200,
        turns: [expect.objectContaining({ status: 'completed' })],
      }),
    );
    expect(runtimeCalls).toBe(1);
  });
});

it.each(['unsupported', 'not-active'] as const)(
  'queues %s active input as an ordered follow-up',
  async (resultKind) => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: string[] = [];
    const onQueued = vi.fn();
    const sendMessage = vi.fn(async () => ({ kind: resultKind }));
    const app = createConversationApplication(
      new InMemoryConversationRepository(),
      {
        runtime: {
          async completeTurn(input) {
            calls.push(input.text);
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
                capabilities: {
                  directInput: resultKind === 'not-active',
                  targetedStop: false,
                },
              },
            });
            if (calls.length === 1) await blocked;
            return {
              kind: 'completed',
              continuationReference: 'thread',
              parts: [],
            };
          },
          sendMessage,
        },
      },
    );
    const first = app.sendMessage(FIRST_PROMPT);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const second = app.sendMessage(
      { ...FIRST_PROMPT, text: 'Follow up' },
      { onQueued },
    );
    await vi.waitFor(() => expect(onQueued).toHaveBeenCalledOnce());
    expect(calls).toHaveLength(1);
    release();
    await first;
    const completed = await second;
    expect(calls).toEqual([FIRST_PROMPT.text.trim(), 'Follow up']);
    expect(completed.turns).toHaveLength(2);
  },
);

it('persists accepted canvas steering in the originating turn without sending it to the native root', async () => {
  let finish!: () => void;
  const blocked = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const sendMessage = vi.fn();
  const steerCanvasWork = vi.fn(async () => 'accepted' as const);
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime: {
        async completeTurn() {
          await blocked;
          return {
            kind: 'completed',
            continuationReference: 'thread',
            parts: [],
          };
        },
        sendMessage,
      },
    },
  );
  const first = app.sendMessage(FIRST_PROMPT);
  await vi.waitFor(async () =>
    expect(await app.read(FIRST_PROMPT.conversationId)).not.toBeNull(),
  );
  const steered = await app.sendMessage(
    { ...FIRST_PROMPT, text: 'Make the header blue' },
    { steerCanvasWork, clientMessageId: 'steering-1' },
  );
  expect(steered.turns).toHaveLength(1);
  expect(steered.turns[0]?.entries.at(-1)).toMatchObject({
    id: 'steering-1',
    text: 'Make the header blue',
  });
  expect(steerCanvasWork).toHaveBeenCalledWith(
    FIRST_PROMPT.conversationId,
    'Make the header blue',
  );
  expect(sendMessage).not.toHaveBeenCalled();
  finish();
  expect((await first).turns[0]?.entries).toHaveLength(3);
});

it('retains a rejected canvas steering failure without sending or queueing the same intent elsewhere', async () => {
  let finish!: () => void;
  const blocked = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const onQueued = vi.fn();
  const sendMessage = vi.fn();
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime: {
        async completeTurn() {
          await blocked;
          return {
            kind: 'completed',
            continuationReference: 'thread',
            parts: [],
          };
        },
        sendMessage,
      },
    },
  );
  const first = app.sendMessage(FIRST_PROMPT);
  await vi.waitFor(async () =>
    expect(await app.read(FIRST_PROMPT.conversationId)).not.toBeNull(),
  );
  await expect(
    app.sendMessage(
      { ...FIRST_PROMPT, text: 'Change it' },
      { onQueued, steerCanvasWork: async () => 'rejected' },
    ),
  ).rejects.toThrow('Canvas work could not accept');
  expect(onQueued).not.toHaveBeenCalled();
  expect(sendMessage).not.toHaveBeenCalled();
  finish();
  await first;
});

it('delivers multiple queued messages once in submission order', async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: string[] = [];
  const onQueued = vi.fn();
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime: {
        async completeTurn(input) {
          calls.push(input.text);
          if (calls.length === 1) await blocked;
          return {
            kind: 'completed',
            continuationReference: 'thread',
            parts: [],
          };
        },
      },
    },
  );
  const first = app.sendMessage(FIRST_PROMPT);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  const second = app.sendMessage(
    { ...FIRST_PROMPT, text: 'Second' },
    { onQueued },
  );
  const third = app.sendMessage(
    { ...FIRST_PROMPT, text: 'Third' },
    { onQueued },
  );
  await vi.waitFor(() => expect(onQueued).toHaveBeenCalledTimes(2));
  release();
  await Promise.all([first, second, third]);
  expect(calls).toEqual([FIRST_PROMPT.text.trim(), 'Second', 'Third']);
  expect((await app.read(FIRST_PROMPT.conversationId))?.turns).toHaveLength(3);
});

it('never recreates a removed conversation for queued input', async () => {
  const calls: string[] = [];
  const onQueued = vi.fn();
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime: {
        async completeTurn(input) {
          calls.push(input.text);
          await new Promise<void>((resolve) =>
            input.signal?.addEventListener('abort', () => resolve(), {
              once: true,
            }),
          );
          return { kind: 'interrupted', continuationReference: 'thread' };
        },
      },
    },
  );
  const first = app.sendMessage(FIRST_PROMPT);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  const queued = app.sendMessage(
    { ...FIRST_PROMPT, text: 'Do not resurrect' },
    { onQueued },
  );
  const rejected = expect(queued).rejects.toThrow(
    'Queued message was cancelled',
  );
  await vi.waitFor(() => expect(onQueued).toHaveBeenCalledOnce());
  await app.delete(FIRST_PROMPT.conversationId);
  await Promise.all([first, rejected]);
  expect(calls).toHaveLength(1);
  expect(await app.read(FIRST_PROMPT.conversationId)).toBeNull();
});

it('does not reroute an uncertain active delivery into a duplicate follow-up', async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const onQueued = vi.fn();
  const calls: string[] = [];
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      runtime: {
        async completeTurn(input) {
          calls.push(input.text);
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
              capabilities: { directInput: true, targetedStop: false },
            },
          });
          await blocked;
          return {
            kind: 'completed',
            continuationReference: 'thread',
            parts: [],
          };
        },
        async sendMessage() {
          return { kind: 'uncertain' };
        },
      },
    },
  );
  const first = app.sendMessage(FIRST_PROMPT);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await expect(
    app.sendMessage({ ...FIRST_PROMPT, text: 'Maybe delivered' }, { onQueued }),
  ).rejects.toThrow('could not confirm');
  expect(onQueued).not.toHaveBeenCalled();
  release();
  await first;
  expect(calls).toHaveLength(1);
});

it('steers owned canvas work after its provider turn ends without starting another native turn', async () => {
  const completeTurn = vi.fn<ConversationRuntime['completeTurn']>(async () => ({
    kind: 'completed',
    continuationReference: 'thread',
    parts: [],
  }));
  const app = createConversationApplication(
    new InMemoryConversationRepository(),
    { runtime: { completeTurn } },
  );
  await app.sendMessage(FIRST_PROMPT);
  const onAccepted = vi.fn();
  const result = await app.sendMessage(
    { ...FIRST_PROMPT, text: 'Adjust the retained preview' },
    {
      onAccepted,
      steerCanvasWork: async () => 'accepted',
    },
  );
  expect(completeTurn).toHaveBeenCalledOnce();
  expect(onAccepted).not.toHaveBeenCalled();
  expect(result.turns).toHaveLength(1);
  expect(result.turns[0]?.entries.at(-1)).toMatchObject({
    text: 'Adjust the retained preview',
  });
});
