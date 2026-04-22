/**
 * `y-indexeddb` provider wrapper with StrictMode safety.
 *
 * React 18 StrictMode double-mounts effects in dev; calling destroy() before
 * `whenSynced` resolves can cause duplicate entries (yjs/y-indexeddb#20). We
 * guard with a `destroyed` flag and await `whenSynced` before destroy.
 */

import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';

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
