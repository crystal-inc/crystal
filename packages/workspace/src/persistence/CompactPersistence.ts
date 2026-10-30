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
import { holdWorkspaceDatabase } from './databaseLock';
import { WORKSPACE_STORE_DB_SUFFIXES } from './types';

const STATE = 'state';
const LOG = 'log';
const COMMITTED = 'committed';
const PENDING = 'pending';
const CURSOR = 'cursor';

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

/** What a reopened document is built from. */
export interface CompactStoredState {
  /** CDS2 committed snapshot, or `null` for a database never compacted. */
  readonly snapshot: Uint8Array | null;
  readonly revision: string | null;
  /** Batches sequenced after the snapshot, in sequence order. */
  readonly log: readonly { readonly seq: number; readonly batch: ClientBatch }[];
  readonly pending: readonly ClientBatch[];
  /** The resume cursor last written ({@link CompactPersistence.writeCursor}), or `null`. */
  readonly cursor: CompactStoredCursor | null;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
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
    req.onerror = () => reject(req.error ?? new Error(`Failed to open ${name}`));
  });
}

/** Replay a stored log into a committed state (in sequence order). */
export function replayStoredLog(state: CompactDocumentState, stored: CompactStoredState): void {
  for (const { seq, batch } of stored.log) if (seq > state.headSeq) replayBatch(state, batch, seq);
}

export class CompactPersistence {
  private readonly db: IDBDatabase;
  private readonly releaseDatabase: () => void;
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
    while (this.sequencesAhead.delete(this.contiguousSeq + 1)) this.contiguousSeq += 1;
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
    let db: IDBDatabase;
    try {
      db = await openDatabase(name);
    } catch (error) {
      release();
      throw error;
    }
    if (options.replace) {
      const clear = db.transaction([STATE, LOG], 'readwrite');
      clear.objectStore(STATE).clear();
      clear.objectStore(LOG).clear();
      try {
        await done(clear);
      } catch (error) {
        db.close();
        release();
        throw error;
      }
    }
    const tx = db.transaction([STATE, LOG], 'readonly');
    const [committed, pending, cursor, keys, values] = await Promise.all([
      request(tx.objectStore(STATE).get(COMMITTED)) as Promise<StoredCommitted | undefined>,
      request(tx.objectStore(STATE).get(PENDING)) as Promise<ClientBatch[] | undefined>,
      request(tx.objectStore(STATE).get(CURSOR)) as Promise<unknown>,
      request(tx.objectStore(LOG).getAllKeys()) as Promise<IDBValidKey[]>,
      request(tx.objectStore(LOG).getAll()) as Promise<ClientBatch[]>,
    ]);
    const log = keys
      .map((key, at) => ({ seq: key as number, batch: values[at]! }))
      .filter((entry) => entry.seq > (committed?.headSeq ?? 0))
      .sort((a, b) => a.seq - b.seq);
    return {
      persistence: new CompactPersistence(db, release, committed?.headSeq ?? 0, log),
      stored: {
        snapshot: committed?.snapshot ?? null,
        revision: committed?.revision ?? null,
        log,
        pending: pending ?? [],
        cursor: isStoredCursor(cursor) ? cursor : null,
      },
    };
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
    const value: StoredCommitted = { headSeq, revision, snapshot: snapshot.slice() };
    const tx = this.db.transaction([STATE, LOG], 'readwrite');
    tx.objectStore(STATE).put(value, COMMITTED);
    tx.objectStore(LOG).delete(IDBKeyRange.upperBound(headSeq));
    this.track(done(tx));
    this.contiguousSeq = Math.max(this.contiguousSeq, headSeq);
    for (const seq of this.sequencesAhead)
      if (seq <= this.contiguousSeq) this.sequencesAhead.delete(seq);
    while (this.sequencesAhead.delete(this.contiguousSeq + 1)) this.contiguousSeq += 1;
  }

  /** Start recording `doc`'s ledger. */
  attach(doc: CompactDocument): void {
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
      tx.objectStore(STATE).put(event.batches.map((batch) => ({ ...batch, ops: [...batch.ops] })), PENDING);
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
    this.compacting = write.catch(() => undefined).finally(() => (this.compacting = null));
    return this.compacting;
  }

  /** Resolves once every write issued so far has landed (or failed). */
  async flush(): Promise<void> {
    while (this.pendingWrites.size > 0) await Promise.all([...this.pendingWrites]);
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    await this.flush();
    this.destroyed = true;
    this.db.close();
    this.releaseDatabase();
  }
}
