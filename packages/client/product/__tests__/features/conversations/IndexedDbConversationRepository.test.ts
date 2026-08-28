import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONVERSATION_DATABASE_NAME,
  IndexedDbConversationRepository,
} from '@/features/conversations/repository/IndexedDbConversationRepository';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));

describe('IndexedDbConversationRepository', () => {
  it('uses a dedicated versioned database name', () => {
    expect(CONVERSATION_DATABASE_NAME).toBe('crystal-conversations-v1');
    expect(CONVERSATION_DATABASE_NAME).not.toMatch(
      /workspace|catalog|plugin|canvas/i,
    );
  });

  it('keeps an explicitly deleted conversation absent from a fresh repository instance', async () => {
    const databaseName = `crystal-conversation-delete-${crypto.randomUUID()}`;
    const repository = new IndexedDbConversationRepository({ databaseName });
    await repository.create({
      version: 1,
      id: 'conversation-1',
      workspaceId: 'workspace-1',
      title: 'Delete this chat',
      selectedModel: 'model-1',
      createdAt: 10,
      lastActivityAt: 10,
      lifecycle: 'active',
      continuationReference: 'opaque-reference',
      turns: [],
    });

    await repository.delete('conversation-1');

    const reopened = new IndexedDbConversationRepository({ databaseName });
    await expect(reopened.read('conversation-1')).resolves.toBeNull();
    await expect(reopened.list()).resolves.toEqual([]);
  });

  it('releases an open connection when the database is deleted and reopens on later use', async () => {
    const databaseName = `crystal-conversation-reset-${crypto.randomUUID()}`;
    const repository = new IndexedDbConversationRepository({ databaseName });
    await repository.list();

    const deletion = indexedDB.deleteDatabase(databaseName);
    await expect(
      new Promise<void>((resolve, reject) => {
        deletion.onsuccess = () => resolve();
        deletion.onerror = () =>
          reject(deletion.error ?? new Error('database deletion failed'));
        deletion.onblocked = () =>
          reject(new Error('database deletion was blocked'));
      }),
    ).resolves.toBeUndefined();

    await expect(repository.list()).resolves.toEqual([]);
  });

  it('fails safely when a persisted record is malformed', async () => {
    const databaseName = `crystal-conversation-malformed-${crypto.randomUUID()}`;
    const repository = new IndexedDbConversationRepository({ databaseName });
    await repository.create({
      version: 1,
      id: 'valid',
      workspaceId: 'workspace-1',
      title: 'Valid',
      selectedModel: 'model-1',
      createdAt: 10,
      lastActivityAt: 10,
      lifecycle: 'active',
      continuationReference: null,
      turns: [],
    });

    const request = indexedDB.open(databaseName);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction('conversations', 'readwrite');
    transaction.objectStore('conversations').put({
      version: 1,
      id: 'malformed',
      workspaceId: 'workspace-1',
      title: 'Malformed',
      selectedModel: 'model-1',
      createdAt: 'not-a-timestamp',
      lastActivityAt: 10,
      lifecycle: 'active',
      continuationReference: null,
      turns: [],
    });
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();

    await expect(repository.list()).rejects.toThrow(
      'Stored conversation record is malformed',
    );
  });

  it.each([
    ['an unsupported version', { version: 2 }],
    ['an arbitrary provider bag', { provider: { nativeId: 'external-1' } }],
    ['a native session path', { sessionPath: '/private/provider/history' }],
    ['a padded persisted identifier', { id: ' conversation-1 ' }],
    ['a whitespace-only title', { title: '   ' }],
    [
      'a whitespace-only continuation reference',
      { continuationReference: ' ' },
    ],
  ])('rejects %s at the stored DTO boundary', async (_name, extra) => {
    const repository = new IndexedDbConversationRepository({
      databaseName: `crystal-conversation-untrusted-${crypto.randomUUID()}`,
    });
    await expect(
      repository.create({
        version: 1,
        id: 'conversation-1',
        workspaceId: 'workspace-1',
        title: 'Neutral title',
        selectedModel: 'model-1',
        createdAt: 10,
        lastActivityAt: 10,
        lifecycle: 'active',
        continuationReference: null,
        turns: [],
        ...extra,
      } as never),
    ).rejects.toThrow('Stored conversation record is malformed');
  });
});
