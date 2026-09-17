import {
  compareConversationActivity,
  decodeConversation,
  type Conversation,
} from '../domain/conversation';
import type { ConversationRepository } from './ConversationRepository';

export const CONVERSATION_DATABASE_NAME = 'crystal-conversations-v1';
const DATABASE_VERSION = 1;
const CONVERSATION_STORE = 'conversations';

interface IndexedDbConversationRepositoryOptions {
  databaseName?: string;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionCompleted(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
  });
}

export class IndexedDbConversationRepository implements ConversationRepository {
  readonly #databaseName: string;
  #databasePromise: Promise<IDBDatabase> | null = null;

  constructor(options: IndexedDbConversationRepositoryOptions = {}) {
    this.#databaseName = options.databaseName ?? CONVERSATION_DATABASE_NAME;
  }

  async create(conversation: Conversation): Promise<void> {
    const decoded = decodeConversation(conversation);
    const database = await this.#database();
    const transaction = database.transaction(CONVERSATION_STORE, 'readwrite');
    transaction.objectStore(CONVERSATION_STORE).add(decoded);
    await transactionCompleted(transaction);
  }

  async read(conversationId: string): Promise<Conversation | null> {
    const database = await this.#database();
    const transaction = database.transaction(CONVERSATION_STORE, 'readonly');
    const value = await requestResult(
      transaction.objectStore(CONVERSATION_STORE).get(conversationId),
    );
    await transactionCompleted(transaction);
    return value === undefined ? null : decodeConversation(value);
  }

  async list(): Promise<Conversation[]> {
    const database = await this.#database();
    const transaction = database.transaction(CONVERSATION_STORE, 'readonly');
    const values = await requestResult(
      transaction.objectStore(CONVERSATION_STORE).getAll(),
    );
    await transactionCompleted(transaction);
    return values.map(decodeConversation).sort(compareConversationActivity);
  }

  async replace(conversation: Conversation): Promise<void> {
    const decoded = decodeConversation(conversation);
    const database = await this.#database();
    const transaction = database.transaction(CONVERSATION_STORE, 'readwrite');
    const store = transaction.objectStore(CONVERSATION_STORE);
    const current = await requestResult(store.get(decoded.id));
    if (current === undefined) {
      transaction.abort();
      throw new Error(`Conversation not found: ${decoded.id}`);
    }
    store.put(decoded);
    await transactionCompleted(transaction);
  }

  async delete(conversationId: string): Promise<void> {
    const database = await this.#database();
    const transaction = database.transaction(CONVERSATION_STORE, 'readwrite');
    transaction.objectStore(CONVERSATION_STORE).delete(conversationId);
    await transactionCompleted(transaction);
  }

  #database(): Promise<IDBDatabase> {
    if (this.#databasePromise !== null) return this.#databasePromise;

    const databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.#databaseName, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(CONVERSATION_STORE)) {
          database.createObjectStore(CONVERSATION_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          if (this.#databasePromise === databasePromise) {
            this.#databasePromise = null;
          }
        };
        resolve(database);
      };
      request.onerror = () => {
        if (this.#databasePromise === databasePromise) {
          this.#databasePromise = null;
        }
        reject(
          request.error ?? new Error('Conversation database failed to open'),
        );
      };
    });
    this.#databasePromise = databasePromise;
    return databasePromise;
  }
}
