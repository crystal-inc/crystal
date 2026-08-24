import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationApplication } from '@/features/conversations/application/createConversationApplication';
import { InMemoryConversationRepository } from '@/features/conversations/repository/InMemoryConversationRepository';
import { IndexedDbConversationRepository } from '@/features/conversations/repository/IndexedDbConversationRepository';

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
