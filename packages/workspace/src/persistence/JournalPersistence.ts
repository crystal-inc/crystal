import { createCacheScope } from '@repo/shared';
import * as Y from 'yjs';
import { upgradeJournalWorkspace } from './migrations/journal/upgradeJournalWorkspace';
import {
  installLocalMutationGuard,
  LocalMutationDeniedError,
} from '@repo/engine/scene';
import { WorkspaceWriteQueue } from './WorkspaceWriteQueue';
import {
  replayJournalPrefix,
  type ReplayedJournalPrefix,
} from './replayJournalPrefix';
import type {
  WorkspaceJournal,
  WorkspaceCommitPreparation,
  WorkspacePersistenceProvider,
  WorkspaceWriteReceipt,
  WorkspaceWriteStatus,
} from './types';

const MAX_PENDING_BYTES = 64 * 1024 * 1024;
// An import is published in a single append. Keep headroom under the native
// transfer ceiling for encoding and rollback. Ordinary edits keep their cap.
const MAX_IMPORT_BYTES = 256 * 1024 * 1024;
/** Later updates kept with the opening records before the replica is better captured anew. */
const MAX_LATER_OPENING_BYTES = 4 * 1024 * 1024;
const byteLengthOf = (records: readonly Uint8Array[]): number =>
  records.reduce((sum, record) => sum + record.byteLength, 0);
class PendingWriteLimitError extends LocalMutationDeniedError {
  readonly userMessage: string;
  constructor(limit: number) {
    super('This operation exceeds the local pending-data limit');
    const size = limit / 1024 / 1024;
    this.userMessage =
      limit === MAX_IMPORT_BYTES
        ? `This import exceeds the ${size} MiB local write limit. Try importing fewer pages.`
        : `This edit exceeds the ${size} MiB local write limit.`;
  }
}
/** One collector for every update on this exact Y.Doc, including inverse Yjs clocks. */
export class JournalPersistence implements WorkspacePersistenceProvider {
  readonly durability = 'disk' as const;
  private readonly queue: WorkspaceWriteQueue;
  private readonly hydrated: Promise<void>;
  private atomic: {
    id: string;
    updates: Uint8Array[];
    bytes: number;
    enqueuedBytes: number;
    importing?: boolean;
  } | null = null;
  private direct: Uint8Array[] = [];
  private directBytes = 0;
  private directWriting: Promise<unknown> | null = null;
  private directScheduled = false;
  private preparation?: WorkspaceCommitPreparation;
  private preparing: Promise<void> | null = null;
  private preparationError: Error | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshot: WorkspaceWriteStatus = Object.freeze({
    phase: 'ready',
    pendingBytes: 0,
    error: null,
  });
  private destroyed = false;
  private releaseGuard?: () => void;
  private readonly journal: WorkspaceJournal;
  private readonly streamId: string;
  private readonly doc: Y.Doc;
  // One owner, one bounded transfer: the records this document was replayed
  // from, followed by every update it emitted since (a pure delete included).
  // Dropped at handoff, teardown, or once the later updates outgrow their bound.
  private readonly opening = createCacheScope();
  private readonly recordsForReplica = this.opening.slot<{
    readonly records: Uint8Array[];
    /** Bytes later updates may still add. */
    room: number;
  } | null>(null);
  private readonly openingUpdateLimit: number;
  constructor(
    journal: WorkspaceJournal,
    streamId: string,
    doc: Y.Doc,
    openingUpdateLimit = 0,
  ) {
    this.openingUpdateLimit = openingUpdateLimit;
    this.journal = journal;
    this.streamId = streamId;
    this.doc = doc;
    this.queue = new WorkspaceWriteQueue(journal);
    this.queue.subscribe(() => this.publish());
    this.hydrated = this.hydrate();
  }
  private async hydrate(): Promise<void> {
    const replayed = await this.replay();
    if (!replayed) return;
    try {
      await upgradeJournalWorkspace(
        this.journal,
        this.streamId,
        replayed.sequence,
        this.doc,
      );
      if (this.destroyed) return;
      // Large journals sometimes already produced an exact combined
      // checkpoint synchronously. Do not trigger compaction for the helper.
      let opening = replayed.openingRecords;
      this.offerCheckpoint({
        ...replayed,
        encode: () => {
          const bytes = replayed.encode();
          if (
            replayed.verified &&
            bytes?.byteLength &&
            bytes.byteLength <= this.openingUpdateLimit
          )
            opening = [bytes];
          return bytes;
        },
      });
      // The replay observer is still active across upgrade and offer.
      if (replayed.isExact() && opening)
        this.recordsForReplica.current = {
          records: opening,
          room: Math.min(
            MAX_LATER_OPENING_BYTES,
            this.openingUpdateLimit - byteLengthOf(opening),
          ),
        };
    } finally {
      replayed.release();
    }
    this.releaseGuard = installLocalMutationGuard(
      this.doc,
      () => {
        const state = this.getSnapshot();
        if (!state.error && state.pendingBytes >= this.pendingLimit)
          throw new PendingWriteLimitError(this.pendingLimit);
        if (this.destroyed || state.phase === 'blocked')
          throw new LocalMutationDeniedError(
            'Local storage is waiting for a durable decision',
          );
      },
      'persistence',
    );
    this.doc.on('update', this.capture);
  }
  /** Only opted-in, verified and bounded records survive replay. */
  private async replay() {
    const loaded = await this.journal.load(this.streamId);
    if (this.destroyed) return null;
    const records = loaded.checkpoint
      ? [loaded.checkpoint, ...loaded.updates]
      : [...loaded.updates];
    const bytes = byteLengthOf(records);
    return {
      verified: loaded.verified,
      openingRecords:
        loaded.verified && bytes > 0 && bytes <= this.openingUpdateLimit
          ? records
          : null,
      sequence: loaded.sequence,
      ...replayJournalPrefix(this.doc, loaded, this),
    };
  }
  private offerCheckpoint({
    sequence,
    size,
    encode,
  }: ReplayedJournalPrefix & { readonly sequence: string }): void {
    try {
      this.journal.offerCheckpoint?.({
        streamId: this.streamId,
        throughSequence: sequence,
        size,
        encode,
      });
    } catch {
      // A checkpoint is optional: the journal that was just read stays complete.
    }
  }
  takeOpeningRecords(): readonly Uint8Array[] | null {
    if (this.destroyed) return null;
    const opening = this.recordsForReplica.current;
    this.recordsForReplica.current = null;
    return this.doc.isDestroyed ||
      this.doc.store.pendingStructs ||
      this.doc.store.pendingDs ||
      this.doc._transaction
      ? null
      : (opening?.records ?? null);
  }
  /** The records stay the whole document only with everything it emitted since. */
  private followOpening(update: Uint8Array): void {
    const opening = this.recordsForReplica.current;
    if (!opening) return;
    opening.room -= update.byteLength;
    if (opening.room < 0) this.recordsForReplica.current = null;
    else opening.records.push(update);
  }
  private capture = (update: Uint8Array): void => {
    if (this.destroyed) return;
    const kept = update.slice();
    this.followOpening(kept);
    if (this.atomic) {
      this.atomic.updates.push(kept);
      this.atomic.bytes += update.byteLength;
    } else {
      this.direct.push(kept);
      this.directBytes += update.byteLength;
      this.scheduleDirect();
    }
    this.publish();
  };
  private scheduleDirect(): void {
    if (
      this.directScheduled ||
      this.directWriting ||
      this.preparing ||
      this.preparationError ||
      this.atomic ||
      this.destroyed
    )
      return;
    this.directScheduled = true;
    queueMicrotask(() => {
      this.directScheduled = false;
      this.publishDirect();
    });
  }
  private publishDirect(force = false): void {
    if (
      !this.direct.length ||
      this.atomic ||
      this.preparing ||
      this.preparationError ||
      (this.directWriting && !force) ||
      this.destroyed
    )
      return;
    if (this.preparation?.pending()) {
      const preparing = this.prepareCommit('direct');
      this.preparing = preparing;
      void preparing
        .finally(() => {
          if (this.preparing === preparing) this.preparing = null;
          this.publishDirect(force);
          this.publish();
        })
        .catch(() => {});
      this.publish();
      return;
    }
    const update = Y.mergeUpdates(this.direct);
    this.direct = [];
    this.directBytes = 0;
    const pending = this.queue.append({
      streamId: this.streamId,
      operationId: crypto.randomUUID(),
      update,
    });
    if (!this.directWriting)
      this.directWriting = pending.finally(() => {
        this.directWriting = null;
        this.scheduleDirect();
      });
    // Direct editing has no awaiting action. Failure is exposed by getSnapshot/flush.
    void pending.catch(() => {});
    void this.directWriting?.catch(() => {});
  }
  whenSynced(): Promise<void> {
    return this.hydrated;
  }
  deferCompaction(): (() => void) | undefined {
    return this.journal.deferCompaction?.(this.streamId);
  }
  getSnapshot = (): WorkspaceWriteStatus => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(): void {
    const queued = this.queue.getSnapshot();
    const pendingBytes =
      queued.pendingBytes +
      this.directBytes +
      (this.atomic ? this.atomic.bytes - this.atomic.enqueuedBytes : 0);
    const error = this.preparationError ?? queued.error;
    const phase =
      error || pendingBytes >= this.pendingLimit
        ? 'blocked'
        : pendingBytes || this.preparing
          ? 'writing'
          : 'ready';
    if (
      this.snapshot.phase === phase &&
      this.snapshot.pendingBytes === pendingBytes &&
      this.snapshot.error === error
    )
      return;
    this.snapshot = Object.freeze({ phase, pendingBytes, error });
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* a view cannot reject retained input */
      }
    }
  }
  setCommitPreparation(
    preparation: WorkspaceCommitPreparation | undefined,
  ): void {
    this.preparation = preparation;
  }
  async prepareCommit(mode: 'atomic' | 'direct'): Promise<void> {
    try {
      do {
        await this.preparation?.prepare(mode);
      } while (this.preparation?.pending());
    } catch (cause) {
      this.preparationError =
        cause instanceof Error
          ? cause
          : new Error('Required local resources are unavailable', { cause });
      this.publish();
      throw this.preparationError;
    }
  }
  beginImportResources(): void {
    if (!this.atomic) throw new Error('An import requires an active atomic');
    this.atomic.importing = true;
  }
  private get pendingLimit(): number {
    return this.atomic?.importing ? MAX_IMPORT_BYTES : MAX_PENDING_BYTES;
  }
  assertCanCaptureBytes(bytes: number): void {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      this.getSnapshot().pendingBytes + bytes > this.pendingLimit
    )
      throw new PendingWriteLimitError(this.pendingLimit);
  }
  beginAtomic(operationId: string): void {
    if (this.atomic) throw new Error('Persistence atomic is already active');
    if (this.preparation && this.direct.length) {
      this.atomic = {
        id: operationId,
        updates: this.direct,
        bytes: this.directBytes,
        enqueuedBytes: 0,
      };
      this.direct = [];
      this.directBytes = 0;
    } else {
      this.publishDirect(true);
      this.atomic = {
        id: operationId,
        updates: [],
        bytes: 0,
        enqueuedBytes: 0,
      };
    }
    this.publish();
  }
  async finishAtomic(
    operationId: string,
    outcome: 'commit' | 'rollback',
  ): Promise<WorkspaceWriteReceipt | null> {
    const atomic = this.atomic;
    if (!atomic || atomic.id !== operationId)
      throw new Error('Persistence atomic identity mismatch');
    if (!atomic.updates.length) {
      this.atomic = null;
      this.publish();
      return null;
    }
    const count = atomic.updates.length;
    const update = Y.mergeUpdates(atomic.updates);
    atomic.enqueuedBytes = atomic.bytes;
    const pending = this.queue.append(
      {
        streamId: this.streamId,
        operationId:
          outcome === 'commit' ? operationId : `${operationId}:compensated`,
        update,
      },
      outcome === 'rollback',
    );
    if (outcome === 'rollback') {
      this.atomic = null;
      this.publish();
      if (this.getSnapshot().phase === 'blocked') {
        void pending.catch(() => {});
        return null;
      }
      return pending;
    }
    let receipt: WorkspaceWriteReceipt;
    try {
      receipt = await pending;
    } catch (error) {
      atomic.enqueuedBytes = 0;
      this.publish();
      throw error;
    }
    if (!this.destroyed) {
      const later = atomic.updates.slice(count);
      this.direct.push(...later);
      this.directBytes += later.reduce(
        (size, bytes) => size + bytes.byteLength,
        0,
      );
      this.atomic = null;
      this.publish();
      this.scheduleDirect();
    }
    return receipt;
  }
  async flush(): Promise<void> {
    await this.hydrated;
    this.preparationError = null;
    this.publish();
    do {
      this.publishDirect();
      await this.preparing;
      if (this.preparationError) throw this.preparationError;
      this.publishDirect();
      await this.queue.flush();
      await this.directWriting;
    } while (this.direct.length || this.directWriting);
  }
  async destroy(): Promise<void> {
    if (this.destroyed) return;
    let hydrated = true;
    try {
      await this.hydrated;
    } catch {
      hydrated = false;
    }
    // Hydration installs the collector only after the complete read succeeds.
    // A failed, unexposed read therefore owns no admitted writes to flush.
    if (hydrated) await this.flush();
    this.destroyed = true;
    this.opening.dispose();
    this.doc.off('update', this.capture);
    this.releaseGuard?.();
    this.queue.dispose();
    this.listeners.clear();
  }
}
