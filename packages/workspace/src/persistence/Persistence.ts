import { registerBrowserPersistenceOwner } from './browserPersistenceMigration';
import type { WorkspaceWriteStatus } from './types';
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
import { needsYjsWorkspaceUpgrade } from '../migrations/prepareYjsWorkspaceUpgrade';
import { upgradeIndexeddbWorkspace } from './migrations/indexeddb/upgradeIndexeddbWorkspace';
import { META, META_WORKSPACE_ID } from '../design-document/workspaceRoots';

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

const BROWSER_READY: WorkspaceWriteStatus = Object.freeze({
  phase: 'ready',
  pendingBytes: 0,
  error: null,
});
export class Persistence {
  readonly durability = 'browser' as const;
  beginAtomic(_operationId: string): void {}
  async finishAtomic(
    _operationId: string,
    _outcome: 'commit' | 'rollback',
  ): Promise<null> {
    return null;
  }
  getSnapshot(): WorkspaceWriteStatus {
    return BROWSER_READY;
  }
  subscribe(_listener: () => void): () => void {
    return () => {};
  }
  async flush(): Promise<void> {
    if (this.destroyed) return;
    await this.whenSynced();
    const db = await (await this.provider)._db;
    if (this.destroyed || !db) return;
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('updates', 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () =>
        reject(
          transaction.error ?? new Error('Browser persistence barrier failed'),
        );
    });
  }
  private readonly provider: Promise<IndexeddbPersistence>;
  private readonly releaseOwner: () => Promise<void>;
  private readonly releaseDatabase: () => void;
  private destroyed = false;

  constructor(dbName: string, ydoc: Y.Doc) {
    this.releaseDatabase = holdWorkspaceDatabase(dbName);
    let owner: ReturnType<typeof registerBrowserPersistenceOwner>;
    try {
      owner = registerBrowserPersistenceOwner(dbName);
    } catch (error) {
      this.releaseDatabase();
      throw error;
    }
    this.releaseOwner = () => owner.release();
    const createProvider = () => {
      const provider = new IndexeddbPersistence(dbName, ydoc);
      // Preserve main's hydration path: no update encoding for the provider's own load.
      ydoc.off('update', provider._storeUpdate);
      return provider;
    };
    this.provider = owner.ready.then(async () => {
      let provider = createProvider();
      try {
        await provider.whenSynced;
        if (needsYjsWorkspaceUpgrade(ydoc)) {
          // Quarantine the old document: no editor runtime or persistence updater
          // has observed it. Release our shared lease before taking admission.
          await provider.destroy();
          await owner.release();
          const update = await upgradeIndexeddbWorkspace(
            dbName,
            ydoc.getMap(META).get(META_WORKSPACE_ID),
          );
          Y.applyUpdate(ydoc, update, 'workspace-schema-upgrade');
          owner = registerBrowserPersistenceOwner(dbName);
          await owner.ready;
          provider = createProvider();
          await provider.whenSynced;
          if (needsYjsWorkspaceUpgrade(ydoc))
            throw new Error(
              'Workspace still requires an upgrade after publication',
            );
        }
        if (!this.destroyed) ydoc.on('update', provider._storeUpdate);
        return provider;
      } catch (error) {
        await provider.destroy().catch(() => undefined);
        throw error;
      }
    });
    void this.provider.catch(async () => {
      this.releaseDatabase();
      await owner.release();
    });
  }

  /** Resolves after the Y.Doc has been bootstrapped from IndexedDB. */
  async whenSynced(): Promise<void> {
    await (
      await this.provider
    ).whenSynced;
  }

  /**
   * Keyed storage in the same IndexedDB database, for records that must not
   * live in the CRDT. Reaching `provider._db` is y-indexeddb's internal handle;
   * this accessor is the one place that does it.
   */
  customValues(): CustomValueStore {
    return new CustomValueStore(async () => (await this.provider)._db);
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    // Wait for any in-flight sync to complete before destroying.
    try {
      const provider = await this.provider;
      await provider.whenSynced.catch(() => undefined);
      await provider.destroy();
    } finally {
      this.releaseDatabase();
      await this.releaseOwner();
    }
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }
}
