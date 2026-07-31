/**
 * `y-indexeddb` provider wrapper with StrictMode safety.
 *
 * React 18 StrictMode double-mounts effects in dev; calling destroy() before
 * `whenSynced` resolves can cause duplicate entries (yjs/y-indexeddb#20). We
 * guard with a `destroyed` flag and await `whenSynced` before destroy.
 */

import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';

export class WorkspaceDatabaseAlreadyExistsError extends Error {
  readonly code = 'WorkspaceDatabaseAlreadyExists' as const;

  constructor(dbName: string) {
    super(`Workspace database "${dbName}" already exists`);
    this.name = 'WorkspaceDatabaseAlreadyExistsError';
  }
}

/**
 * Atomically create and reserve a brand-new y-indexeddb database.
 *
 * IndexedDB serializes database creation across tabs. Exactly one caller sees
 * `onupgradeneeded` and creates the schema; every existing/concurrent caller is
 * rejected without opening or mutating the document.
 */
export function reserveNewWorkspaceDatabase(dbName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let created = false;
    const request = indexedDB.open(dbName);
    request.onupgradeneeded = () => {
      created = true;
      const db = request.result;
      db.createObjectStore('updates', { autoIncrement: true });
      db.createObjectStore('custom');
    };
    request.onerror = () =>
      reject(
        request.error ??
          new Error(`Failed to reserve workspace database "${dbName}"`),
      );
    request.onsuccess = () => {
      request.result.close();
      if (created) resolve();
      else reject(new WorkspaceDatabaseAlreadyExistsError(dbName));
    };
  });
}

export class Persistence {
  private readonly provider: IndexeddbPersistence;
  private destroyed = false;

  constructor(dbName: string, ydoc: Y.Doc) {
    this.provider = new IndexeddbPersistence(dbName, ydoc);
  }

  /** Resolves after the Y.Doc has been bootstrapped from IndexedDB. */
  async whenSynced(): Promise<void> {
    await this.provider.whenSynced;
  }

  /**
   * Atomically reads or initializes a value in y-indexeddb's existing custom
   * store. Readwrite transactions against the same key serialize across tabs,
   * so only the transaction that observes an absent value invokes `create`.
   */
  async getOrCreateCustomValue<T>(key: string, create: () => T): Promise<T> {
    const db = await this.provider._db;
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readwrite');
      const store = transaction.objectStore('custom');
      const request = store.get(key);
      let value: T;

      request.onsuccess = () => {
        try {
          if (request.result === undefined) {
            value = create();
            store.put(value, key);
          } else {
            value = request.result as T;
          }
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(value);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async getCustomValue<T>(key: string): Promise<T | undefined> {
    const db = await this.provider._db;
    return new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readonly');
      const request = transaction.objectStore('custom').get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async putCustomValue<T>(key: string, value: T): Promise<void> {
    const db = await this.provider._db;
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readwrite');
      transaction.objectStore('custom').put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async deleteCustomValue(key: string): Promise<void> {
    const db = await this.provider._db;
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('custom', 'readwrite');
      transaction.objectStore('custom').delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  /**
   * Applies a synchronous read-modify-write operation under IndexedDB's
   * per-store transaction serialization. Callers use this for small authority
   * records that must be compared and replaced across independent tabs.
   */
  async updateCustomValue<T, Result>(
    key: string,
    update: (current: T | undefined) => {
      value: T | undefined;
      result: Result;
    },
  ): Promise<Result> {
    const db = await this.provider._db;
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

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    // Wait for any in-flight sync to complete before destroying.
    await this.provider.whenSynced.catch(() => undefined);
    this.provider.destroy();
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }
}
