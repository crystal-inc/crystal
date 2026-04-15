import type { StorageAdapter, SerializedWorkspace, SerializedPage, WorkspaceMetadata } from '@repo/engine/workspace';

const DB_VERSION = 1;

export class IndexedDBAdapter implements StorageAdapter {
  private dbName: string;
  private dbPromise: Promise<IDBDatabase>;

  constructor(dbName: string = 'designer-db') {
    this.dbName = dbName;
    this.dbPromise = this.open();
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('workspaces')) {
          db.createObjectStore('workspaces', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('pages')) {
          const pageStore = db.createObjectStore('pages', { keyPath: 'id' });
          pageStore.createIndex('workspaceId', 'workspaceId', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async tx(
    stores: string | string[],
    mode: IDBTransactionMode,
  ): Promise<IDBTransaction> {
    const db = await this.dbPromise;
    return db.transaction(stores, mode);
  }

  private request<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async listWorkspaces(): Promise<WorkspaceMetadata[]> {
    const txn = await this.tx('workspaces', 'readonly');
    const workspaces = (await this.request(
      txn.objectStore('workspaces').getAll(),
    )) as SerializedWorkspace[];

    return workspaces
      .map((ws) => ({
        id: ws.id,
        name: ws.name,
        createdAt: ws.createdAt,
        updatedAt: ws.updatedAt,
        pageCount: ws.pageIds.length,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async loadWorkspace(id: string): Promise<SerializedWorkspace | null> {
    const txn = await this.tx('workspaces', 'readonly');
    const result = await this.request(txn.objectStore('workspaces').get(id));
    return (result as SerializedWorkspace) ?? null;
  }

  async saveWorkspace(workspace: SerializedWorkspace): Promise<void> {
    const txn = await this.tx('workspaces', 'readwrite');
    await this.request(txn.objectStore('workspaces').put(workspace));
  }

  async deleteWorkspace(id: string): Promise<void> {
    await this.deletePagesForWorkspace(id);
    const txn = await this.tx('workspaces', 'readwrite');
    await this.request(txn.objectStore('workspaces').delete(id));
  }

  async loadPage(id: string): Promise<SerializedPage | null> {
    const txn = await this.tx('pages', 'readonly');
    const result = await this.request(txn.objectStore('pages').get(id));
    return (result as SerializedPage) ?? null;
  }

  async savePage(page: SerializedPage): Promise<void> {
    const txn = await this.tx('pages', 'readwrite');
    await this.request(txn.objectStore('pages').put(page));
  }

  async deletePage(id: string): Promise<void> {
    const txn = await this.tx('pages', 'readwrite');
    await this.request(txn.objectStore('pages').delete(id));
  }

  async deletePagesForWorkspace(workspaceId: string): Promise<void> {
    const txn = await this.tx('pages', 'readwrite');
    const store = txn.objectStore('pages');
    const index = store.index('workspaceId');
    const keys = await this.request(index.getAllKeys(workspaceId));
    for (const key of keys) {
      store.delete(key);
    }
    await new Promise<void>((resolve, reject) => {
      txn.oncomplete = () => resolve();
      txn.onerror = () => reject(txn.error);
    });
  }
}
