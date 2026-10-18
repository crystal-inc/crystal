/**
 * `y-indexeddb` provider wrapper with StrictMode safety.
 *
 * React 18 StrictMode double-mounts effects in dev; calling destroy() before
 * `whenSynced` resolves can cause duplicate entries (yjs/y-indexeddb#20). We
 * guard with a `destroyed` flag and await `whenSynced` before destroy.
 */

import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { CustomValueStore } from './CustomValueStore';
import { holdWorkspaceDatabase } from './databaseLock';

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
  /** Marks the database as in use for cross-tab cleanup (see `databaseLock`). */
  private readonly releaseDatabase: () => void;
  private destroyed = false;

  constructor(dbName: string, ydoc: Y.Doc) {
    this.releaseDatabase = holdWorkspaceDatabase(dbName);
    const provider = new IndexeddbPersistence(dbName, ydoc);
    this.provider = provider;
    // y-indexeddb listens for updates from construction, so loading the stored
    // state made Yjs encode every loaded struct into an update message only for
    // that listener to discard it as its own (2 s for modern-100k). Nothing else
    // writes before `whenSynced`, so listen from the moment loading completes:
    // `synced` is emitted synchronously right after the load transaction.
    ydoc.off('update', provider._storeUpdate);
    provider.once('synced', () => {
      if (!this.destroyed) ydoc.on('update', provider._storeUpdate);
    });
  }

  /** Resolves after the Y.Doc has been bootstrapped from IndexedDB. */
  async whenSynced(): Promise<void> {
    await this.provider.whenSynced;
  }

  /**
   * Keyed storage in the same IndexedDB database, for records that must not
   * live in the CRDT. Reaching `provider._db` is y-indexeddb's internal handle;
   * this accessor is the one place that does it.
   */
  customValues(): CustomValueStore {
    return new CustomValueStore(() => this.provider._db);
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    // Wait for any in-flight sync to complete before destroying.
    await this.provider.whenSynced.catch(() => undefined);
    // The database stays marked in use until its connection has actually closed.
    void Promise.resolve(this.provider.destroy()).finally(this.releaseDatabase);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }
}
