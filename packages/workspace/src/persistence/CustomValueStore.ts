/**
 * Keyed value store over y-indexeddb's `custom` object store.
 *
 * The catalog keeps records that must NOT live in the CRDT — preview manifests
 * and image bytes that every tab rewrites, and the device bootstrap — so it
 * needs plain keyed storage next to the document. IndexedDB gives that for free
 * in the database y-indexeddb already opened; this type is the only place that
 * knows it.
 *
 * Every method runs in ONE transaction, which is also the concurrency model:
 * IndexedDB serializes readwrite transactions per store across tabs, so
 * `update` is a genuine compare-and-set and `getMany` is a consistent read.
 */
import type { KeyedValueStore } from './KeyedValueStore';
export class CustomValueStore implements KeyedValueStore {
  private readonly database: () => Promise<IDBDatabase>;

  constructor(database: () => Promise<IDBDatabase>) {
    this.database = database;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const [value] = await this.getMany<T>([key]);
    return value;
  }

  /**
   * Read many keys in ONE readonly transaction.
   *
   * A collection screen resolves a preview per workspace; issuing a transaction
   * each would turn one list into N round trips against a store that serializes
   * them.
   */
  async getMany<T>(keys: readonly string[]): Promise<(T | undefined)[]> {
    if (keys.length === 0) return [];
    const db = await this.database();
    return new Promise<(T | undefined)[]>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readonly');
      const store = transaction.objectStore('custom');
      const values = new Array<T | undefined>(keys.length);
      keys.forEach((key, index) => {
        const request = store.get(key);
        request.onsuccess = () => {
          values[index] = request.result as T | undefined;
        };
        request.onerror = () => reject(request.error);
      });
      transaction.oncomplete = () => resolve(values);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async put<T>(key: string, value: T): Promise<void> {
    const db = await this.database();
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readwrite');
      transaction.objectStore('custom').put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async delete(key: string): Promise<void> {
    const db = await this.database();
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readwrite');
      transaction.objectStore('custom').delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  /**
   * Read a value, or initialize it once. Exactly one caller across all tabs
   * observes the absent value and runs `create`.
   */
  async getOrCreate<T>(key: string, create: () => T): Promise<T> {
    return this.update<T, T>(key, (current) => {
      const value = current ?? create();
      return { value, result: value };
    });
  }

  /**
   * Read-modify-write under IndexedDB's per-store serialization. `update`
   * returning `value: undefined` deletes the key.
   */
  async update<T, Result>(
    key: string,
    update: (current: T | undefined) => {
      value: T | undefined;
      result: Result;
    },
  ): Promise<Result> {
    const db = await this.database();
    return new Promise<Result>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readwrite');
      const store = transaction.objectStore('custom');
      const request = store.get(key);
      let result: Result;

      request.onsuccess = () => {
        try {
          const next = update(request.result as T | undefined);
          result = next.result;
          if (next.value === undefined) store.delete(key);
          else store.put(next.value, key);
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }
}
