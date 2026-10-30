export interface DocumentSyncOrigin {
  readonly endpoint: string;
  readonly sessionId: string;
  readonly linkId?: string;
}
/** A complete immutable source is required before an independent lane can be selected. */
export function hasCompleteDocumentSyncOrigin(
  origin: DocumentSyncOrigin | undefined,
): origin is DocumentSyncOrigin {
  return (
    origin !== undefined &&
    typeof origin.endpoint === 'string' &&
    origin.endpoint.length > 0 &&
    typeof origin.sessionId === 'string' &&
    origin.sessionId.length > 0 &&
    (origin.linkId === undefined ||
      (typeof origin.linkId === 'string' && origin.linkId.length > 0))
  );
}
export function documentSyncSourceKey(
  accountId: string,
  workspaceId: string,
  origin?: DocumentSyncOrigin,
): string {
  return JSON.stringify([
    accountId,
    workspaceId,
    ...(hasCompleteDocumentSyncOrigin(origin)
      ? [origin.endpoint, origin.sessionId, origin.linkId ?? null]
      : []),
  ]);
}
/** Retained bytes require explicit recovery; the runner never rebinds their authority. */
export class DocumentOriginBlockedError extends Error {
  readonly code = 'DOCUMENT_ORIGIN_BLOCKED';
  readonly status = 409;
  readonly workspaceId: string;
  readonly reason:
    | 'missing-origin'
    | 'session-changed'
    | 'endpoint-changed'
    | 'catalog-unavailable';
  constructor(
    workspaceId: string,
    reason: DocumentOriginBlockedError['reason'],
  ) {
    super(
      'Pending document bytes need origin recovery; they remain saved locally.',
    );
    this.workspaceId = workspaceId;
    this.reason = reason;
  }
}
import { hashFrozenBlob } from './hashFrozenBlob';

type BaseRecord = Readonly<{
  origin?: DocumentSyncOrigin;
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

/**
 * `image` carries bytes a document references by content key (`updateId` is
 * that key, the bytes' SHA-256). It precedes every seed and update in the
 * drain, so a key never reaches the server before the bytes it names.
 */
export type OutboxRecord = BaseRecord &
  (
    | Readonly<{ kind: 'seed'; generation: null; updateId: null }>
    | Readonly<{ kind: 'update'; generation: number; updateId: string }>
    | Readonly<{ kind: 'image'; generation: null; updateId: string }>
  );
export type SeedInput = Pick<
  BaseRecord,
  'accountId' | 'workspaceId' | 'bytes' | 'origin'
>;
export type UpdateInput = SeedInput & { generation: number; updateId: string };

// V3 payloads are immutable raw bytes, separate from ticket/digest metadata.
// Old inline Blob/typed-array records remain readable and normalize only after
// their exact bytes have been successfully materialized.
type StoredRecord<T extends OutboxRecord = OutboxRecord> =
  T extends OutboxRecord
    ? Omit<T, 'bytes' | 'sha256'> & {
        sha256: string | null;
      } & (
          | { payloadVersion: 3; bytes?: never }
          | { payloadVersion?: never; bytes: Blob | Uint8Array }
        )
    : never;
const DATABASE_VERSION = 3;
type StoredSource = { record: StoredRecord; bytes?: Uint8Array };

function readStoredSource(
  store: IDBObjectStore,
  operationId: string,
  done: (value: StoredSource | null) => void,
  fail: (error: unknown) => void,
): void {
  const request = store.get(operationId);
  request.onsuccess = () => {
    const record: StoredRecord | undefined = request.result;
    if (!record) return done(null);
    if (record.payloadVersion !== 3) return done({ record });
    // Both reads belong to one transaction. A concurrent remove cannot leave
    // metadata from before deletion paired with a missing payload from after it.
    const payload = store.transaction.objectStore('payloads').get(operationId);
    payload.onsuccess = () => {
      const value: { bytes?: unknown } | undefined = payload.result;
      if (!isRawBytes(value?.bytes))
        return fail(
          new Error(
            'The saved document payload is unavailable. Its pending operation is retained.',
          ),
        );
      done({
        record,
        bytes: new Uint8Array(
          value.bytes.buffer,
          value.bytes.byteOffset,
          value.bytes.byteLength,
        ),
      });
    };
  };
}

function isRawBytes(value: unknown): value is Uint8Array {
  return (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === '[object Uint8Array]'
  );
}

function hashSource(bytes: Uint8Array): Blob {
  const source =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : bytes.slice();
  return new Blob([source]);
}

export type OutboxEntry = Pick<
  OutboxRecord,
  'operationId' | 'accountId' | 'workspaceId' | 'kind'
> & {
  sequence: number;
  legacy: boolean;
};

async function materialize(
  record: StoredRecord,
  source: Blob | Uint8Array,
): Promise<OutboxRecord> {
  const bytes =
    source instanceof Blob
      ? new Uint8Array(await source.arrayBuffer())
      : source;
  if (bytes.byteLength !== record.byteLength)
    throw new Error('The saved document bytes do not match their length.');
  // A legacy file-backed handle is replaced only after the actual bytes read
  // from it prove the saved digest. A failed read/proof leaves its source intact.
  const digest =
    record.sha256 === null || record.payloadVersion !== 3
      ? await hashFrozenBlob(hashSource(bytes))
      : record.sha256;
  if (record.sha256 !== null && record.sha256 !== digest)
    throw new Error('The saved document bytes do not match their digest.');
  const sha256 = record.sha256 ?? digest;
  return publicRecord(record, bytes, sha256);
}

function publicRecord(
  stored: StoredRecord,
  bytes: Uint8Array,
  sha256: string,
): OutboxRecord {
  const { payloadVersion: _version, bytes: _bytes, ...metadata } = stored;
  return { ...metadata, bytes, sha256 };
}

// A transient reservation lane belongs to the actual database factory/name.
// Sharing it across outbox instances prevents compatibility conversion from
// letting a later local update reserve first. Hashing and network work remain
// outside the lane; completed lanes leave no retained cache or document state.
const reservations = new WeakMap<IDBFactory, Map<string, Promise<void>>>();
function reserveInOrder<T>(
  factory: IDBFactory,
  name: string,
  reserve: () => Promise<T>,
): Promise<T> {
  let lanes = reservations.get(factory);
  if (!lanes) {
    lanes = new Map();
    reservations.set(factory, lanes);
  }
  const result = (lanes.get(name) ?? Promise.resolve()).then(reserve);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  lanes.set(name, settled);
  void settled.then(() => {
    if (lanes.get(name) !== settled) return;
    lanes.delete(name);
    if (lanes.size === 0) reservations.delete(factory);
  });
  return result;
}

/** Route-independent storage: no open WorkspaceDoc or live CRDT is required. */
export class DocumentSyncOutbox {
  private database: Promise<IDBDatabase>;
  private readonly indexedDB: IDBFactory;
  private readonly name: string;

  constructor(input: { indexedDB?: IDBFactory; name?: string } = {}) {
    this.indexedDB = input.indexedDB ?? globalThis.indexedDB;
    this.name = input.name ?? 'crystal-document-sync-outbox';
    this.database = new Promise((resolve, reject) => {
      const unavailable = (code: string) =>
        Object.assign(
          new Error(
            'Could not open pending document uploads. Close or reload older Crystal tabs, then retry. Your local bytes are preserved.',
          ),
          { code },
        );
      // A request queued behind another blocked open may never get onblocked.
      // Bound every caller's wait, while retaining the uncancellable IDB request.
      const timeout = setTimeout(
        () => reject(unavailable('OUTBOX_OPEN_TIMEOUT')),
        5_000,
      );
      const request = this.indexedDB.open(this.name, DATABASE_VERSION);
      request.onblocked = () => {
        clearTimeout(timeout);
        reject(unavailable('OUTBOX_UPGRADE_BLOCKED'));
      };
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('operations')) {
          const store = database.createObjectStore('operations', {
            keyPath: 'operationId',
          });
          store.createIndex('account', 'accountId');
          store.createIndex('identity', 'identity', { unique: true });
        }
        if (!database.objectStoreNames.contains('payloads'))
          database.createObjectStore('payloads', { keyPath: 'operationId' });
        if (database.objectStoreNames.contains('schedule')) return;
        const schedule = database.createObjectStore('schedule', {
          keyPath: 'sequence',
          autoIncrement: true,
        });
        schedule.createIndex('account', 'accountId');
        schedule.createIndex('operation', 'operationId', { unique: true });
        // Old UUID order cannot establish update chronology. Preserve every byte
        // and mark legacy entries explicitly for document-local recovery gating.
        const cursorRequest = request
          .transaction!.objectStore('operations')
          .openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const record: StoredRecord = cursor.value;
          schedule.add({
            operationId: record.operationId,
            accountId: record.accountId,
            workspaceId: record.workspaceId,
            kind: record.kind,
            legacy: true,
          });
          cursor.continue();
        };
      };
      request.onsuccess = () => {
        clearTimeout(timeout);
        request.result.onversionchange = () => request.result.close();
        // open() cannot be cancelled after onblocked. Once old tabs release it,
        // retain the safely upgraded connection so the next explicit retry works.
        this.database = Promise.resolve(request.result);
        resolve(request.result);
      };
      request.onerror = () => {
        clearTimeout(timeout);
        reject(request.error);
      };
    });
    // Opening is eager; callers may attach only after the bounded failure fires.
    void this.database.catch(() => undefined);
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

  /** Same bytes under the same key freeze once: the identity is the key. */
  freezeImage(input: SeedInput & { key: string }): Promise<OutboxRecord> {
    const { key, ...rest } = input;
    return this.freeze({
      ...rest,
      kind: 'image',
      generation: null,
      updateId: key,
    });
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

  /**
   * Whether any account has anything pending for the workspace: a seed or an update, under any
   * origin. Reads schedule metadata only. A cached copy of the document is never discarded while
   * this holds — whatever recovery those bytes need, it should find the copy where it was.
   */
  hasPendingForWorkspace(workspaceId: string): Promise<boolean> {
    return this.transaction('readonly', (store, done) => {
      const request = store.transaction.objectStore('schedule').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) done(false);
        else if (
          (cursor.value as { workspaceId?: string }).workspaceId === workspaceId
        )
          done(true);
        else cursor.continue();
      };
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
        | { kind: 'image'; generation: null; updateId: string }
      ),
  ): Promise<OutboxRecord> {
    // Keep bytes durable even offline. The authenticated server publishes the
    // document limit with upload capabilities and enforces it at ticket issue.
    if (!input.bytes.length)
      throw new Error('Cannot sync an empty document update.');
    // Snapshot exactly this view before the reservation lane can await another
    // writer. The caller may edit or reuse its backing buffer immediately.
    const { bytes: inputBytes, origin, ...metadata } = input;
    const bytes = inputBytes.slice();
    const identity = JSON.stringify([
      input.accountId,
      input.workspaceId,
      input.kind,
      input.generation,
      input.updateId,
    ]);
    const record: StoredRecord = {
      ...metadata,
      ...(origin === undefined ? {} : { origin: { ...origin } }),
      payloadVersion: 3,
      sha256: null,
      byteLength: bytes.byteLength,
      operationId: crypto.randomUUID(),
      uploadUrl: null,
      uploadId: null,
      state: 'frozen',
    };
    // Reserve sequence and exact bytes atomically before any asynchronous digest.
    // A crash here leaves a complete recoverable operation, never an empty slot.
    const reserve = (candidate: StoredRecord) =>
      this.transaction<StoredRecord>('readwrite', (store, done, fail) => {
        const request = store.index('identity').get(identity);
        request.onsuccess = () => {
          try {
            const existing: StoredRecord | undefined = request.result;
            if (existing) {
              done(existing);
            } else {
              store.add({ ...candidate, identity });
              store.transaction.objectStore('payloads').add({
                operationId: candidate.operationId,
                bytes,
              });
              store.transaction.objectStore('schedule').add({
                operationId: candidate.operationId,
                accountId: candidate.accountId,
                workspaceId: candidate.workspaceId,
                kind: candidate.kind,
                legacy: false,
              });
              done(candidate);
            }
          } catch (error) {
            fail(error);
          }
        };
      });
    const stored = await reserveInOrder(this.indexedDB, this.name, () =>
      reserve(record),
    );
    const complete =
      stored.operationId === record.operationId
        ? await this.complete(stored, bytes)
        : await this.get(stored.operationId);
    if (!complete) throw new Error('The pending upload no longer exists.');
    if (
      input.kind !== 'seed' &&
      stored.operationId !== record.operationId &&
      complete.sha256 !== (await hashFrozenBlob(new Blob([bytes])))
    )
      throw new Error('An update ID cannot be reused for different bytes.');
    return complete;
  }

  private async complete(
    stored: StoredRecord,
    knownBytes?: Uint8Array,
  ): Promise<OutboxRecord> {
    const source = stored.payloadVersion === 3 ? knownBytes : stored.bytes;
    if (!source) throw new Error('The saved document payload was not loaded.');
    const record = await materialize(stored, source);
    if (stored.payloadVersion !== 3 || stored.sha256 === null) {
      const normalized = await this.transaction<StoredRecord | null>(
        'readwrite',
        (store, done, fail) => {
          const request = store.get(record.operationId);
          request.onsuccess = () => {
            const current: StoredRecord | undefined = request.result;
            // Hashing/legacy reads happen outside the transaction. A completed
            // upload must stay removed, and a newer ticket/state must survive.
            if (!current) return done(null);
            if (!sameImmutableRecord(current, record))
              return fail(new Error('The saved document identity changed.'));
            if (current.sha256 !== null && current.sha256 !== record.sha256)
              return fail(
                new Error(
                  'The saved document bytes do not match their digest.',
                ),
              );
            const { bytes: _legacyBytes, ...currentMetadata } = current;
            const next: StoredRecord = {
              ...currentMetadata,
              payloadVersion: 3,
              sha256: record.sha256,
            };
            if (current.payloadVersion !== 3)
              store.transaction.objectStore('payloads').add({
                operationId: record.operationId,
                bytes: record.bytes,
              });
            if (current.payloadVersion !== 3 || current.sha256 === null)
              store.put(next);
            done(next);
          };
        },
      );
      if (normalized)
        return publicRecord(normalized, record.bytes, record.sha256);
    }
    return record;
  }

  private async completeWithFreshBlob(
    stored: StoredRecord,
    bytes?: Uint8Array,
  ): Promise<OutboxRecord> {
    try {
      return await this.complete(stored, bytes);
    } catch (error) {
      if (!(stored.bytes instanceof Blob) || !isLocalBlobReadFailure(error))
        throw error;
      // A WebKit IndexedDB connection can retain a stale Blob handle. Open a
      // second read-only connection and re-clone the same durable operation.
      // Never replace its bytes or identity, and retry only once.
      const request = this.indexedDB.open(this.name, DATABASE_VERSION);
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const fresh = await new Promise<StoredSource | null>(
          (resolve, reject) => {
            const transaction = database.transaction(
              ['operations', 'payloads'],
              'readonly',
            );
            let source: StoredSource | null = null;
            readStoredSource(
              transaction.objectStore('operations'),
              stored.operationId,
              (value) => {
                source = value;
              },
              (failure) => {
                transaction.abort();
                reject(failure);
              },
            );
            transaction.oncomplete = () => resolve(source);
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
          },
        );
        if (fresh === null) throw error;
        return await this.complete(fresh.record, fresh.bytes);
      } finally {
        database.close();
      }
    }
  }

  get(operationId: string): Promise<OutboxRecord | null> {
    return this.transaction<StoredSource | null>(
      'readonly',
      (store, done, fail) => {
        readStoredSource(store, operationId, done, fail);
      },
    ).then((source) =>
      source === null
        ? null
        : this.completeWithFreshBlob(source.record, source.bytes),
    );
  }

  /** Read only the original stored source; Blob handles are cloned, never decoded or hashed. */
  getMetadata(
    operationId: string,
  ): Promise<Pick<
    OutboxRecord,
    'operationId' | 'accountId' | 'workspaceId' | 'kind' | 'origin'
  > | null> {
    return this.transaction('readonly', (store, done) => {
      const request = store.get(operationId);
      request.onsuccess = () => {
        const record: StoredRecord | undefined = request.result;
        done(
          record
            ? {
                operationId: record.operationId,
                accountId: record.accountId,
                workspaceId: record.workspaceId,
                kind: record.kind,
                ...(record.origin === undefined
                  ? {}
                  : { origin: record.origin }),
              }
            : null,
        );
      };
    });
  }

  /** Scheduling never reads or materializes the potentially 128 MiB payloads. */
  listEntries(accountId: string): Promise<OutboxEntry[]> {
    return this.transaction<OutboxEntry[]>('readonly', (store, done) => {
      const request = store.transaction
        .objectStore('schedule')
        .index('account')
        .getAll(accountId);
      request.onsuccess = () => done(request.result);
    });
  }

  async list(accountId: string): Promise<OutboxRecord[]> {
    const entries = await this.listEntries(accountId);
    const records = await Promise.all(
      entries.map((entry) => this.get(entry.operationId)),
    );
    return records.filter((record) => record !== null);
  }

  /**
   * The optional record belongs to a trusted transfer owner that keeps its
   * bytes unchanged until upload completes. Reuse only its bytes after checking
   * immutable identity; ticket/state metadata always comes from this transaction.
   * Ordinary callers omit it and receive an independent durable payload read.
   */
  setTransfer(
    operationId: string,
    transfer: Pick<BaseRecord, 'uploadUrl' | 'uploadId' | 'state'>,
    materialized?: OutboxRecord,
  ): Promise<OutboxRecord> {
    return this.transaction<StoredRecord>('readwrite', (store, done, fail) => {
      const request = store.get(operationId);
      request.onsuccess = () => {
        if (!request.result) {
          fail(new Error('The pending upload no longer exists.'));
          return;
        }
        const record: StoredRecord = { ...request.result, ...transfer };
        if (
          materialized &&
          (!sameImmutableRecord(record, materialized) ||
            materialized.operationId !== operationId ||
            materialized.sha256 !== record.sha256)
        ) {
          fail(
            new Error(
              'The materialized document does not match the saved operation.',
            ),
          );
          return;
        }
        // Legacy records normalize before their first mutable transition. This
        // branch only writes lightweight metadata for an already raw payload.
        if (record.payloadVersion !== 3) {
          done(record);
          return;
        }
        store.put(record);
        done(record);
      };
    }).then(async (record) => {
      if (record.payloadVersion !== 3) {
        const normalized = await this.completeWithFreshBlob(record);
        return this.setTransfer(operationId, transfer, normalized);
      }
      return materialized
        ? publicRecord(record, materialized.bytes, materialized.sha256)
        : this.get(operationId).then((current) => {
            if (!current)
              throw new Error('The pending upload no longer exists.');
            return current;
          });
    });
  }

  remove(operationId: string): Promise<void> {
    return this.transaction('readwrite', (store, done) => {
      store.delete(operationId);
      store.transaction.objectStore('payloads').delete(operationId);
      const schedule = store.transaction.objectStore('schedule');
      const request = schedule.index('operation').getKey(operationId);
      request.onsuccess = () => {
        if (request.result !== undefined) schedule.delete(request.result);
        done(undefined);
      };
    });
  }

  private async transaction<T>(
    mode: IDBTransactionMode,
    run: (
      store: IDBObjectStore,
      done: (value: T) => void,
      fail: (error: unknown) => void,
    ) => void,
  ): Promise<T> {
    const database = await this.database;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(
        ['operations', 'schedule', 'payloads'],
        mode,
      );
      let result: T;
      transaction.oncomplete = () => resolve(result);
      let failure: unknown;
      transaction.onerror = (event) => {
        // Request errors bubble before transaction.error is necessarily set.
        // Keep the original browser failure rather than rejecting with null.
        failure ??=
          event.target instanceof IDBRequest
            ? event.target.error
            : transaction.error;
        reject(failure ?? new Error('Could not save the pending upload.'));
      };
      transaction.onabort = () =>
        reject(
          failure ??
            transaction.error ??
            new Error('Could not save the pending upload.'),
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

function isLocalBlobReadFailure(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'name' in error &&
    error.name === 'NotFoundError'
  );
}

function sameImmutableRecord(a: StoredRecord, b: OutboxRecord): boolean {
  return (
    a.operationId === b.operationId &&
    a.accountId === b.accountId &&
    a.workspaceId === b.workspaceId &&
    a.kind === b.kind &&
    a.generation === b.generation &&
    a.updateId === b.updateId &&
    a.byteLength === b.byteLength &&
    a.byteLength === b.bytes.byteLength &&
    a.origin?.endpoint === b.origin?.endpoint &&
    a.origin?.sessionId === b.origin?.sessionId &&
    a.origin?.linkId === b.origin?.linkId
  );
}
