import { hashFrozenBlob } from './hashFrozenBlob';

type BaseRecord = Readonly<{
  accountId: string;
  workspaceId: string;
  operationId: string;
  bytes: Uint8Array;
  sha256: string;
  byteLength: number;
  uploadUrl: string | null;
  uploadId: string | null;
  state: 'frozen' | 'transferring' | 'committing';
}>;

export type OutboxRecord = BaseRecord &
  (
    | Readonly<{ kind: 'seed'; generation: null; updateId: null }>
    | Readonly<{ kind: 'update'; generation: number; updateId: string }>
  );
export type SeedInput = Pick<BaseRecord, 'accountId' | 'workspaceId' | 'bytes'>;
export type UpdateInput = SeedInput & { generation: number; updateId: string };

// IndexedDB clones Blob handles without synchronously serializing the binary
// payload on every ticket/state update. Typed arrays remain readable for outboxes
// written by earlier builds; callers still receive independent byte arrays.
type StoredRecord<T extends OutboxRecord = OutboxRecord> =
  T extends OutboxRecord
    ? Omit<T, 'bytes'> & { bytes: Blob | Uint8Array }
    : never;

async function materialize(record: StoredRecord): Promise<OutboxRecord> {
  const bytes =
    record.bytes instanceof Blob
      ? new Uint8Array(await record.bytes.arrayBuffer())
      : record.bytes;
  return { ...record, bytes };
}

/** Route-independent storage: no open WorkspaceDoc or live CRDT is required. */
export class DocumentSyncOutbox {
  private readonly database: Promise<IDBDatabase>;

  constructor(input: { indexedDB?: IDBFactory; name?: string } = {}) {
    this.database = new Promise((resolve, reject) => {
      const request = (input.indexedDB ?? globalThis.indexedDB).open(
        input.name ?? 'crystal-document-sync-outbox',
        1,
      );
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('operations', {
          keyPath: 'operationId',
        });
        store.createIndex('account', 'accountId');
        store.createIndex('identity', 'identity', { unique: true });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  freezeSeed(input: SeedInput): Promise<OutboxRecord> {
    return this.freeze({
      ...input,
      kind: 'seed',
      generation: null,
      updateId: null,
    });
  }

  freezeUpdate(input: UpdateInput): Promise<OutboxRecord> {
    return this.freeze({ ...input, kind: 'update' });
  }

  /** Identity-only lookup: do not materialize a potentially 128 MiB blob. */
  hasSeed(accountId: string, workspaceId: string): Promise<boolean> {
    return this.transaction('readonly', (store, done) => {
      const identity = JSON.stringify([
        accountId,
        workspaceId,
        'seed',
        null,
        null,
      ]);
      const request = store.index('identity').getKey(identity);
      request.onsuccess = () => done(request.result !== undefined);
    });
  }

  /** Scan only index keys: recovery must not load large pending byte blobs. */
  hasUpdate(accountId: string, workspaceId: string): Promise<boolean> {
    const prefix =
      JSON.stringify([accountId, workspaceId, 'update']).slice(0, -1) + ',';
    return this.transaction('readonly', (store, done) => {
      const request = store.index('identity').openKeyCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) done(false);
        else if (
          typeof cursor.key === 'string' &&
          cursor.key.startsWith(prefix)
        )
          done(true);
        else cursor.continue();
      };
    });
  }

  private async freeze(
    input: SeedInput &
      (
        | { kind: 'seed'; generation: null; updateId: null }
        | { kind: 'update'; generation: number; updateId: string }
      ),
  ): Promise<OutboxRecord> {
    if (!input.bytes.length || input.bytes.length > 128 * 1024 * 1024)
      throw new Error('This document is too large to sync (maximum 128 MiB).');
    // Blob captures immutable bytes before callers continue editing. Read them
    // asynchronously so the snapshot copy and WebCrypto's own input copy do not
    // occupy one UI task, and reuse the same handle for IndexedDB persistence.
    const source =
      input.bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(
            input.bytes.buffer,
            input.bytes.byteOffset,
            input.bytes.byteLength,
          )
        : input.bytes.slice();
    const frozenBlob = new Blob([source]);
    const sha256 = await hashFrozenBlob(frozenBlob);
    const bytes = new Uint8Array(await frozenBlob.arrayBuffer());
    const identity = JSON.stringify([
      input.accountId,
      input.workspaceId,
      input.kind,
      input.generation,
      input.updateId,
    ]);
    const record: OutboxRecord = {
      ...input,
      bytes,
      sha256,
      byteLength: bytes.length,
      operationId: crypto.randomUUID(),
      uploadUrl: null,
      uploadId: null,
      state: 'frozen',
    };
    const storedRecord: StoredRecord = { ...record, bytes: frozenBlob };
    return this.transaction<StoredRecord>('readwrite', (store, done, fail) => {
      const request = store.index('identity').get(identity);
      request.onsuccess = () => {
        const existing: StoredRecord | undefined = request.result;
        if (existing) {
          if (input.kind === 'update' && existing.sha256 !== sha256) {
            fail(
              new Error('An update ID cannot be reused for different bytes.'),
            );
            return;
          }
          done(existing);
        } else {
          store.add({ ...storedRecord, identity });
          done(record);
        }
      };
    }).then(materialize);
  }

  get(operationId: string): Promise<OutboxRecord | null> {
    return this.transaction<StoredRecord | null>('readonly', (store, done) => {
      const request = store.get(operationId);
      request.onsuccess = () => done(request.result ?? null);
    }).then((record) => (record === null ? null : materialize(record)));
  }

  list(accountId: string): Promise<OutboxRecord[]> {
    return this.transaction<StoredRecord[]>('readonly', (store, done) => {
      const request = store.index('account').getAll(accountId);
      request.onsuccess = () => done(request.result);
    }).then((records) => Promise.all(records.map(materialize)));
  }

  setTransfer(
    operationId: string,
    transfer: Pick<BaseRecord, 'uploadUrl' | 'uploadId' | 'state'>,
  ): Promise<OutboxRecord> {
    return this.transaction<StoredRecord>('readwrite', (store, done, fail) => {
      const request = store.get(operationId);
      request.onsuccess = () => {
        if (!request.result) {
          fail(new Error('The pending upload no longer exists.'));
          return;
        }
        const record: StoredRecord = { ...request.result, ...transfer };
        store.put(record);
        done(record);
      };
    }).then(materialize);
  }

  remove(operationId: string): Promise<void> {
    return this.transaction('readwrite', (store, done) => {
      store.delete(operationId);
      done(undefined);
    });
  }

  private async transaction<T>(
    mode: IDBTransactionMode,
    run: (
      store: IDBObjectStore,
      done: (value: T) => void,
      fail: (error: Error) => void,
    ) => void,
  ): Promise<T> {
    const database = await this.database;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('operations', mode);
      let result: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () =>
        reject(
          transaction.error ?? new Error('Could not save the pending upload.'),
        );
      run(
        transaction.objectStore('operations'),
        (value) => {
          result = value;
        },
        (error) => {
          transaction.abort();
          reject(error);
        },
      );
    });
  }
}
