/**
 * IndexedDB persistence of a compact-backed workspace (plan stage S5, the
 * subset a reload needs): the committed state, the batches sequenced since
 * it was written, and the batches the server has not answered yet.
 *
 * Layout (database `<workspace db>:compact`):
 *
 * | store     | key         | value                                            |
 * | --------- | ----------- | ------------------------------------------------ |
 * | `state`   | `committed` | `{ headSeq, revision, snapshot }` — CDS2 bytes   |
 * | `state`   | `pending`   | `ClientBatch[]` — unanswered local batches      |
 * | `state`   | `cursor`    | `{ generation, serverSeq, stateHash? }` — the    |
 * |           |             | server head the realtime client holds (resume)   |
 * | `log`     | seq         | `ClientBatch` — sequenced after the snapshot    |
 *
 * Why this shape: it is a write-ahead log. Every ledger event of the
 * document becomes ONE small IndexedDB write, issued synchronously from the
 * event, so writes land in the order the document made them (IndexedDB runs
 * transactions over the same stores in creation order): a local batch
 * rewrites `pending` (a handful of batches — the server answers quickly), a
 * sequenced batch appends to `log`. Nothing per edit is proportional to the
 * document. The snapshot is rewritten only by COMPACTION — after the log
 * reaches {@link COMPACT_LOG_ENTRIES} entries, or after the document has been
 * quiet for {@link COMPACT_IDLE_MS} — in one transaction that also drops the
 * log entries it now contains, so a crash at any point leaves either the old
 * snapshot + its log or the new snapshot + the rest.
 *
 * Opening reads all three: the snapshot (lazily decoded by
 * `CompactDocument.fromSnapshot`), the log replayed into the committed state
 * in sequence order, then the pending batches restored over it and sent
 * again (they keep their op ids, so a server that did see one answers it
 * idempotently).
 *
 * Resources (images, fonts, plugin data, ledgers) stay in the workspace's
 * resource Y.Doc, persisted next to this by the ordinary y-indexeddb
 * `Persistence` under `<workspace db>:compact-resources`.
 */
import {
  encodeSnapshot,
  replayBatch,
  type ClientBatch,
  type CompactDocumentState,
} from '@repo/document-ops';
import type { CompactDocument, CompactLedgerEvent } from '@repo/engine/compact';
import {
  holdWorkspaceDatabase,
  workspaceDatabaseLockName,
} from './databaseLock';
import {
  registerBrowserPersistenceOwner,
  withBrowserPersistenceMigration,
} from './browserPersistenceMigration';
import { WORKSPACE_STORE_DB_SUFFIXES } from './types';
import type { PreparedCompactWorkspaceUpgrade } from '../migrations/prepareCompactWorkspaceUpgrade';

const STATE = 'state';
const LOG = 'log';
const COMMITTED = 'committed';
const PENDING = 'pending';
const CURSOR = 'cursor';
export const COMPACT_UPGRADE_BACKUPS_KEY = 'crystal:compact-upgrade-backups';

/**
 * The server head a realtime transport holds for this copy: the contiguous
 * sequence it has applied in one generation, and the state hash after it when
 * known. Opaque to persistence; written by the host's transport adapter and
 * read back to resume by cursor instead of downloading a snapshot.
 */
export interface CompactStoredCursor {
  readonly generation: number;
  readonly serverSeq: number;
  readonly stateHash?: string;
}

function isStoredCursor(value: unknown): value is CompactStoredCursor {
  if (typeof value !== 'object' || value === null) return false;
  const cursor = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(cursor.generation) &&
    Number.isSafeInteger(cursor.serverSeq) &&
    (cursor.stateHash === undefined || typeof cursor.stateHash === 'string')
  );
}

/** Log length that triggers compaction. */
export const COMPACT_LOG_ENTRIES = 500;
/** Quiet time after the last sequenced batch before compaction. */
export const COMPACT_IDLE_MS = 5_000;

export function compactWorkspaceDbName(workspaceDbName: string): string {
  return workspaceDbName + WORKSPACE_STORE_DB_SUFFIXES.compact;
}

export function compactResourcesDbName(workspaceDbName: string): string {
  return workspaceDbName + WORKSPACE_STORE_DB_SUFFIXES.compactResources;
}

interface StoredCommitted {
  readonly headSeq: number;
  readonly revision: string;
  readonly snapshot: Uint8Array;
}

interface StoredAdmissionSource {
  readonly committed: StoredCommitted | undefined;
  readonly pending: readonly ClientBatch[] | undefined;
  readonly cursor: unknown;
  readonly keys: readonly IDBValidKey[];
  readonly values: readonly ClientBatch[];
}

/** Compare structured-cloned durable records, including absent values and bytes. */
function equalStoredValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left instanceof Uint8Array && right instanceof Uint8Array)
    return (
      left.length === right.length &&
      left.every((byte, index) => byte === right[index])
    );
  if (left instanceof Date && right instanceof Date)
    return left.getTime() === right.getTime();
  if (left instanceof ArrayBuffer && right instanceof ArrayBuffer)
    return equalStoredValue(new Uint8Array(left), new Uint8Array(right));
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((item, index) => equalStoredValue(item, right[index]))
    );
  if (
    typeof left !== 'object' ||
    left === null ||
    typeof right !== 'object' ||
    right === null
  )
    return false;
  const prototype: unknown = Object.getPrototypeOf(left);
  if (
    prototype !== Object.getPrototypeOf(right) ||
    (prototype !== Object.prototype && prototype !== null)
  )
    return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = Object.keys(leftRecord);
  return (
    keys.length === Object.keys(rightRecord).length &&
    keys.every(
      (key) =>
        Object.hasOwn(rightRecord, key) &&
        equalStoredValue(leftRecord[key], rightRecord[key]),
    )
  );
}

function admittedState(source: StoredAdmissionSource): CompactStoredState {
  return {
    snapshot: source.committed?.snapshot ?? null,
    revision: source.committed?.revision ?? null,
    log: source.keys
      .map((key, index) => ({
        seq: key as number,
        batch: source.values[index]!,
      }))
      .filter((entry) => entry.seq > (source.committed?.headSeq ?? 0))
      .sort((left, right) => left.seq - right.seq),
    pending: source.pending ?? [],
    cursor: isStoredCursor(source.cursor) ? source.cursor : null,
  };
}

/** What a reopened document is built from. */
export interface CompactStoredState {
  /** CDS2 committed snapshot, or `null` for a database never compacted. */
  readonly snapshot: Uint8Array | null;
  readonly revision: string | null;
  /** Batches sequenced after the snapshot, in sequence order. */
  readonly log: readonly {
    readonly seq: number;
    readonly batch: ClientBatch;
  }[];
  readonly pending: readonly ClientBatch[];
  /** The resume cursor last written ({@link CompactPersistence.writeCursor}), or `null`. */
  readonly cursor: CompactStoredCursor | null;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () =>
      reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STATE)) db.createObjectStore(STATE);
      if (!db.objectStoreNames.contains(LOG)) db.createObjectStore(LOG);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error(`Failed to open ${name}`));
  });
}

/** Replay a stored log into a committed state (in sequence order). */
export function replayStoredLog(
  state: CompactDocumentState,
  stored: CompactStoredState,
): void {
  for (const { seq, batch } of stored.log)
    if (seq > state.headSeq) replayBatch(state, batch, seq);
}

export class CompactPersistence {
  private readonly db: IDBDatabase;
  private releaseDatabase: (() => void) | null;
  private doc: CompactDocument | null = null;
  private unsubscribe: (() => void) | null = null;
  private logEntries: number;
  // Snapshot coverage plus the log's contiguous prefix. The document's head
  // is only the maximum observed sequence: a local ACK can overtake replay.
  private contiguousSeq: number;
  private readonly sequencesAhead = new Set<number>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingWrites = new Set<Promise<void>>();
  private compacting: Promise<void> | null = null;
  private destroyed = false;
  /** The first write failure; reported once, and by {@link flush}. */
  private failure: unknown = null;

  private constructor(
    db: IDBDatabase,
    release: () => void,
    snapshotHead: number,
    log: readonly { readonly seq: number }[],
    private admissionSource: StoredAdmissionSource | null,
    private readonly name: string,
    private browserOwner: ReturnType<
      typeof registerBrowserPersistenceOwner
    > | null,
  ) {
    this.db = db;
    this.releaseDatabase = release;
    this.logEntries = log.length;
    this.contiguousSeq = snapshotHead;
    for (const { seq } of log) this.observeSequence(seq);
  }

  /** Retain only out-of-order rows until their preceding rows arrive. */
  private observeSequence(seq: number): void {
    if (seq <= this.contiguousSeq) return;
    if (seq !== this.contiguousSeq + 1) {
      this.sequencesAhead.add(seq);
      return;
    }
    this.contiguousSeq = seq;
    while (this.sequencesAhead.delete(this.contiguousSeq + 1))
      this.contiguousSeq += 1;
  }

  /**
   * Open (creating if needed) and read what is stored. `replace` empties the
   * copy first (one transaction): the caller is about to open the document
   * from a newer snapshot, and the old committed state, log, pending batches
   * and cursor belong to a state the server no longer answers for.
   */
  static async open(
    name: string,
    options: { readonly replace?: boolean } = {},
  ): Promise<{ persistence: CompactPersistence; stored: CompactStoredState }> {
    const release = holdWorkspaceDatabase(name);
    let browserOwner: ReturnType<
      typeof registerBrowserPersistenceOwner
    > | null = null;
    let db: IDBDatabase | null = null;
    try {
      browserOwner = registerBrowserPersistenceOwner(name);
      await browserOwner.ready;
      db = await openDatabase(name);
      if (options.replace) {
        const clear = db.transaction([STATE, LOG], 'readwrite');
        clear.objectStore(STATE).clear();
        clear.objectStore(LOG).clear();
        await done(clear);
      }
      const tx = db.transaction([STATE, LOG], 'readonly');
      const [committed, pending, cursor, keys, values] = await Promise.all([
        request(tx.objectStore(STATE).get(COMMITTED)) as Promise<
          StoredCommitted | undefined
        >,
        request(tx.objectStore(STATE).get(PENDING)) as Promise<
          ClientBatch[] | undefined
        >,
        request(tx.objectStore(STATE).get(CURSOR)) as Promise<unknown>,
        request(tx.objectStore(LOG).getAllKeys()) as Promise<IDBValidKey[]>,
        request(tx.objectStore(LOG).getAll()) as Promise<ClientBatch[]>,
      ]);
      const admissionSource = { committed, pending, cursor, keys, values };
      const stored = admittedState(admissionSource);
      return {
        persistence: new CompactPersistence(
          db,
          release,
          committed?.headSeq ?? 0,
          stored.log,
          admissionSource,
          name,
          browserOwner,
        ),
        stored,
      };
    } catch (error) {
      db?.close();
      await browserOwner?.release();
      release();
      throw error;
    }
  }

  /** Publish a prepared migration before runtime attachment. */
  publishUpgrade(
    stored: CompactStoredState,
    prepared: PreparedCompactWorkspaceUpgrade,
  ): Promise<CompactStoredState> {
    return this.publishState(stored, prepared, 'migration', prepared);
  }

  /** Replace a validated server source without deleting the previous copy first. */
  publishReplacement(
    stored: CompactStoredState,
    replacement: Pick<
      PreparedCompactWorkspaceUpgrade,
      'snapshot' | 'revision' | 'pending' | 'headSeq'
    >,
    preparedMigration?: PreparedCompactWorkspaceUpgrade,
  ): Promise<CompactStoredState> {
    return this.publishState(
      stored,
      replacement,
      'replacement',
      preparedMigration,
    );
  }

  private async publishState(
    stored: CompactStoredState,
    prepared: Pick<
      PreparedCompactWorkspaceUpgrade,
      'snapshot' | 'revision' | 'pending' | 'headSeq'
    >,
    kind: 'migration' | 'replacement',
    migration?: PreparedCompactWorkspaceUpgrade,
  ): Promise<CompactStoredState> {
    if (this.destroyed || this.doc || !this.admissionSource)
      throw new Error(
        'Compact upgrade requires an unattached persistence owner',
      );
    const hasLocks = typeof navigator !== 'undefined' && !!navigator.locks;
    if (migration && !hasLocks)
      throw new Error('Upgrading this compact workspace requires Web Locks');
    // Current-schema replacement keeps the established unsupported-browser
    // behavior. A real schema conversion requires proven exclusive admission.
    if (!hasLocks) return this.commitState(stored, prepared, kind, migration);
    const owner = this.browserOwner;
    this.browserOwner = null;
    // Released clients know only this original shared database lease. Retire
    // our own copy before requiring exclusive admission on that same name.
    this.releaseDatabase?.();
    this.releaseDatabase = null;
    await owner?.release();
    try {
      return await withBrowserPersistenceMigration([this.name], () =>
        navigator.locks.request(
          workspaceDatabaseLockName(this.name),
          { mode: 'exclusive', ifAvailable: true },
          (lock) => {
            if (!lock)
              throw new Error('Close open compact workspaces before upgrading');
            return this.commitState(stored, prepared, kind, migration);
          },
        ),
      );
    } finally {
      if (!this.destroyed) {
        this.releaseDatabase = holdWorkspaceDatabase(this.name);
        this.browserOwner = registerBrowserPersistenceOwner(this.name);
        await this.browserOwner.ready;
      }
    }
  }

  private async commitState(
    stored: CompactStoredState,
    prepared: Pick<
      PreparedCompactWorkspaceUpgrade,
      'snapshot' | 'revision' | 'pending' | 'headSeq'
    >,
    kind: 'migration' | 'replacement',
    migration?: PreparedCompactWorkspaceUpgrade,
  ): Promise<CompactStoredState> {
    const admissionSource = this.admissionSource;
    if (this.destroyed || this.doc || !admissionSource)
      throw new Error(
        'Compact upgrade requires an unattached persistence owner',
      );
    if (!equalStoredValue(stored, admittedState(admissionSource)))
      throw new Error('Compact upgrade source does not match the opened copy');
    const committed: StoredCommitted = {
      snapshot: prepared.snapshot.slice(),
      headSeq: prepared.headSeq,
      revision: prepared.revision,
    };
    // The sequence/generation still describe this committed source. Its old
    // content hash cannot describe a transformed representation.
    const cursor =
      kind === 'migration' && stored.cursor ? { ...stored.cursor } : null;
    if (cursor) delete cursor.stateHash;
    const nextSource: StoredAdmissionSource = {
      committed,
      pending: prepared.pending,
      cursor: cursor ?? undefined,
      keys: [],
      values: [],
    };
    await new Promise<void>((resolve, reject) => {
      const transaction = this.db.transaction([STATE, LOG], 'readwrite');
      const state = transaction.objectStore(STATE);
      const log = transaction.objectStore(LOG);
      const currentCommitted = state.get(COMMITTED);
      const currentPending = state.get(PENDING);
      const currentCursor = state.get(CURSOR);
      const keys = log.getAllKeys();
      const values = log.getAll();
      const history = state.get(COMPACT_UPGRADE_BACKUPS_KEY);
      let remaining = 6;
      let failure: unknown;
      const publish = () => {
        if (--remaining !== 0) return;
        try {
          const current: StoredAdmissionSource = {
            committed: currentCommitted.result,
            pending: currentPending.result,
            cursor: currentCursor.result,
            keys: keys.result,
            values: values.result,
          };
          if (
            this.destroyed ||
            this.doc ||
            this.admissionSource !== admissionSource ||
            !equalStoredValue(current, admissionSource)
          )
            throw new Error(
              'Compact workspace changed while preparing its upgrade; reopen it to try again',
            );
          const backups: unknown = history.result;
          if (backups !== undefined && !Array.isArray(backups))
            throw new Error('Compact upgrade recovery history is malformed');
          const backup = {
            source: admissionSource,
            kind,
            ...(migration
              ? {
                  fromVersion: migration.fromVersion,
                  toVersion: migration.toVersion,
                  appliedMigrationIds: migration.appliedMigrationIds,
                  sourceCapture: migration.sourceCapture,
                }
              : {}),
          };
          state.put(
            [...(backups ?? []).slice(-1), backup],
            COMPACT_UPGRADE_BACKUPS_KEY,
          );
          state.put(committed, COMMITTED);
          state.put(prepared.pending, PENDING);
          if (cursor) state.put(cursor, CURSOR);
          else state.delete(CURSOR);
          log.clear();
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      // Publication remains inside the final IndexedDB success callback:
      // no async transform can let this transaction commit before its writes.
      for (const read of [
        currentCommitted,
        currentPending,
        currentCursor,
        keys,
        values,
        history,
      ])
        read.onsuccess = publish;
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () =>
        reject(
          failure ??
            transaction.error ??
            new Error('Compact upgrade was not committed'),
        );
    });
    this.admissionSource = null;
    this.contiguousSeq = prepared.headSeq;
    this.sequencesAhead.clear();
    this.logEntries = 0;
    return admittedState(nextSource);
  }

  /**
   * The resume cursor stored under `name`, without opening the document:
   * `null` when the database holds none (never synced with a server, or
   * absent — opening creates it empty, which is harmless).
   */
  static async readCursor(name: string): Promise<CompactStoredCursor | null> {
    const release = holdWorkspaceDatabase(name);
    try {
      const db = await openDatabase(name);
      try {
        const tx = db.transaction([STATE], 'readonly');
        const [cursor, committed] = await Promise.all([
          request(tx.objectStore(STATE).get(CURSOR)) as Promise<unknown>,
          request(tx.objectStore(STATE).count(COMMITTED)),
        ]);
        // An empty copy cannot resume whatever its cursor says.
        return committed > 0 && isStoredCursor(cursor) ? cursor : null;
      } finally {
        db.close();
      }
    } finally {
      release();
    }
  }

  /**
   * Record the server head the document now holds. Issued after the ledger
   * writes of the batches it covers (the caller writes it once they are
   * applied), so a crash never leaves a cursor ahead of the stored state.
   */
  writeCursor(cursor: CompactStoredCursor | null): void {
    if (this.destroyed) return;
    const tx = this.db.transaction([STATE], 'readwrite');
    if (cursor === null) tx.objectStore(STATE).delete(CURSOR);
    else
      tx.objectStore(STATE).put(
        {
          generation: cursor.generation,
          serverSeq: cursor.serverSeq,
          ...(cursor.stateHash ? { stateHash: cursor.stateHash } : {}),
        },
        CURSOR,
      );
    this.track(done(tx));
  }

  /**
   * Store `snapshot` (CDS2) as the committed state, verbatim — a document
   * opened from a server snapshot, so a reload before the first compaction
   * finds the state its log continues from.
   */
  seedCommitted(snapshot: Uint8Array, headSeq: number, revision: string): void {
    if (this.destroyed) return;
    const value: StoredCommitted = {
      headSeq,
      revision,
      snapshot: snapshot.slice(),
    };
    const tx = this.db.transaction([STATE, LOG], 'readwrite');
    tx.objectStore(STATE).put(value, COMMITTED);
    tx.objectStore(LOG).delete(IDBKeyRange.upperBound(headSeq));
    this.track(done(tx));
    this.contiguousSeq = Math.max(this.contiguousSeq, headSeq);
    for (const seq of this.sequencesAhead)
      if (seq <= this.contiguousSeq) this.sequencesAhead.delete(seq);
    while (this.sequencesAhead.delete(this.contiguousSeq + 1))
      this.contiguousSeq += 1;
  }

  /** Start recording `doc`'s ledger. */
  attach(doc: CompactDocument): void {
    this.admissionSource = null;
    this.doc = doc;
    this.unsubscribe = doc.subscribeLedger((event) => this.record(event));
  }

  /** Record `batches` as the pending list (restored before {@link attach}). */
  recordPending(batches: readonly ClientBatch[]): void {
    this.record({ kind: 'pending', batches });
  }

  private record(event: CompactLedgerEvent): void {
    if (this.destroyed) return;
    const tx = this.db.transaction([STATE, LOG], 'readwrite');
    if (event.kind === 'pending') {
      tx.objectStore(STATE).put(
        event.batches.map((batch) => ({ ...batch, ops: [...batch.ops] })),
        PENDING,
      );
    } else {
      tx.objectStore(LOG).put(event.batch, event.seq);
      this.observeSequence(event.seq);
      this.logEntries += 1;
      this.scheduleCompaction();
    }
    this.track(done(tx));
  }

  private track(write: Promise<void>): void {
    const tracked = write.catch((error) => {
      if (this.failure === null) {
        this.failure = error;
        console.error('[workspace] compact persistence write failed', error);
      }
    });
    this.pendingWrites.add(tracked);
    void tracked.finally(() => this.pendingWrites.delete(tracked));
  }

  private scheduleCompaction(): void {
    if (this.logEntries >= COMPACT_LOG_ENTRIES) {
      void this.compact();
      return;
    }
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.compact();
    }, COMPACT_IDLE_MS);
  }

  /**
   * Rewrite the snapshot from the committed state and drop the log it covers.
   * Decodes every page first: a lazily opened state is a partial view.
   */
  compact(): Promise<void> {
    if (this.compacting) return this.compacting;
    const doc = this.doc;
    if (!doc || this.destroyed) return Promise.resolve();
    // A snapshot cannot claim rows that are still missing. Keep the old
    // snapshot and complete WAL; arrival of the missing row schedules again.
    if (this.contiguousSeq < doc.committed.headSeq) return Promise.resolve();
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    doc.loadAllPages();
    const headSeq = doc.committed.headSeq;
    const value: StoredCommitted = {
      headSeq,
      revision: doc.committedRevision,
      snapshot: encodeSnapshot(doc.committed),
    };
    const tx = this.db.transaction([STATE, LOG], 'readwrite');
    tx.objectStore(STATE).put(value, COMMITTED);
    tx.objectStore(LOG).delete(IDBKeyRange.upperBound(headSeq));
    this.logEntries = 0;
    const write = done(tx);
    this.track(write);
    this.compacting = write
      .catch(() => undefined)
      .finally(() => (this.compacting = null));
    return this.compacting;
  }

  /** Resolves once every write issued so far has landed (or failed). */
  async flush(): Promise<void> {
    while (this.pendingWrites.size > 0)
      await Promise.all([...this.pendingWrites]);
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    await this.flush();
    this.destroyed = true;
    this.admissionSource = null;
    this.db.close();
    await this.browserOwner?.release();
    this.browserOwner = null;
    this.releaseDatabase?.();
    this.releaseDatabase = null;
  }
}
