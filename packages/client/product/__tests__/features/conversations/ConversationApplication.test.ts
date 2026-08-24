import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationApplication } from '@/features/conversations/application/createConversationApplication';
import type { ConversationRuntime } from '@/features/conversations/runtime/ConversationRuntime';
import { InMemoryConversationRepository } from '@/features/conversations/repository/InMemoryConversationRepository';
import { IndexedDbConversationRepository } from '@/features/conversations/repository/IndexedDbConversationRepository';
import type { ConversationRepository } from '@/features/conversations/repository/ConversationRepository';

const FIRST_PROMPT = {
  conversationId: 'conversation-1',
  workspaceId: 'workspace-1',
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

    it('rejects an empty prompt without creating history', async () => {
      const application = deterministicApplication(createRepository());

      await expect(
        application.acceptFirstPrompt({ ...FIRST_PROMPT, text: ' \n\t ' }),
      ).rejects.toThrow('Prompt must contain visible text');
      await expect(application.list()).resolves.toEqual([]);
    });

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
                { kind: 'text', phase: 'commentary', text: 'I will keep it calm.' },
                { kind: 'text', phase: 'final', text: 'The onboarding flow is ready.' },
              ],
            }
          : {
              kind: 'completed',
              continuationReference: 'opaque-session-reference',
              parts: [
                { kind: 'text', phase: 'final', text: 'The follow-up is complete.' },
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

    const first = await firstApplication.submitPrompt(FIRST_PROMPT);

    expect(calls[0]).toEqual({
      workspaceId: 'workspace-1',
      selectedModel: 'model-1',
      continuationReference: null,
      text: 'Design a calm onboarding flow with a concise first step.',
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
              { kind: 'text', phase: 'commentary', text: 'I will keep it calm.' },
              { kind: 'text', phase: 'final', text: 'The onboarding flow is ready.' },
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
    await expect(freshApplication.read('conversation-1')).resolves.toEqual(first);

    const resumed = await freshApplication.submitPrompt({
      ...FIRST_PROMPT,
      text: 'Make the final step even shorter.',
    });

    expect(calls[1]).toEqual({
      workspaceId: 'workspace-1',
      selectedModel: 'model-1',
      continuationReference: 'opaque-session-reference',
      text: 'Make the final step even shorter.',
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
              { kind: 'text', phase: 'final', text: 'The follow-up is complete.' },
            ],
          }),
        ],
      }),
    );
    await expect(
      new IndexedDbConversationRepository({ databaseName }).read('conversation-1'),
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

    await expect(application.submitPrompt(FIRST_PROMPT)).rejects.toThrow(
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
    const submission = application.submitPrompt(FIRST_PROMPT);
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

    await expect(application.submitPrompt(FIRST_PROMPT)).rejects.toThrow(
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

    const failed = await application.submitPrompt(FIRST_PROMPT);

    expect(failed.turns[0]).toEqual(
      expect.objectContaining({
        status: 'failed',
        error: 'The agent could not complete this turn',
        entries: [expect.objectContaining({ kind: 'user-message' })],
      }),
    );
    expect(JSON.stringify(failed)).not.toContain('provider');
    await expect(
      application.submitPrompt({ ...FIRST_PROMPT, text: 'Try again' }),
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

    const uncertain = await application.submitPrompt(FIRST_PROMPT);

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
      application.submitPrompt({ ...FIRST_PROMPT, text: 'Do not replay it' }),
    ).rejects.toThrow('Conversation already has a nonterminal turn');
    expect(runtimeCalls).toBe(1);
  });

  it('rejects a second submission while one turn owns the runtime', async () => {
    let releaseRuntime!: () => void;
    const runtimeStarted = new Promise<void>((resolve) => {
      releaseRuntime = resolve;
    });
    let runtimeCalls = 0;
    const application = createConversationApplication(
      new InMemoryConversationRepository(),
      {
        now: () => 100,
        generateId: () => `id-${crypto.randomUUID()}`,
        runtime: {
          async completeTurn() {
            runtimeCalls += 1;
            await runtimeStarted;
            return {
              kind: 'completed',
              continuationReference: 'opaque-reference',
              parts: [{ kind: 'text', phase: 'final', text: 'Answer' }],
            };
          },
        },
      },
    );
    const first = application.submitPrompt(FIRST_PROMPT);
    await vi.waitFor(() => expect(runtimeCalls).toBe(1));

    await expect(
      application.submitPrompt({ ...FIRST_PROMPT, text: 'Queued prompt' }),
    ).rejects.toThrow('Conversation already has a nonterminal turn');
    expect(runtimeCalls).toBe(1);

    releaseRuntime();
    await first;
  });
});
