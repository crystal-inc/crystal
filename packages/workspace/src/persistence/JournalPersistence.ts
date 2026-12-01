import * as Y from 'yjs';
import { upgradeJournalWorkspace } from './migrations/journal/upgradeJournalWorkspace';
import {
  installLocalMutationGuard,
  LocalMutationDeniedError,
} from '@repo/engine/scene';
import { WorkspaceWriteQueue } from './WorkspaceWriteQueue';
import type {
  WorkspaceJournal,
  WorkspaceCommitPreparation,
  WorkspacePersistenceProvider,
  WorkspaceWriteReceipt,
  WorkspaceWriteStatus,
} from './types';

const MAX_PENDING_BYTES = 64 * 1024 * 1024;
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
  constructor(journal: WorkspaceJournal, streamId: string, doc: Y.Doc) {
    this.journal = journal;
    this.streamId = streamId;
    this.doc = doc;
    this.queue = new WorkspaceWriteQueue(journal);
    this.queue.subscribe(() => this.publish());
    this.hydrated = this.hydrate();
  }
  private async hydrate(): Promise<void> {
    const loaded = await this.journal.load(this.streamId);
    if (this.destroyed) return;
    if (loaded.checkpoint) Y.applyUpdate(this.doc, loaded.checkpoint, this);
    for (const update of loaded.updates) Y.applyUpdate(this.doc, update, this);
    await upgradeJournalWorkspace(
      this.journal,
      this.streamId,
      loaded.sequence,
      this.doc,
    );
    if (this.destroyed) return;
    this.releaseGuard = installLocalMutationGuard(
      this.doc,
      () => {
        const state = this.getSnapshot();
        if (
          this.destroyed ||
          state.phase === 'blocked' ||
          state.pendingBytes >= MAX_PENDING_BYTES
        )
          throw new LocalMutationDeniedError(
            'Local storage is waiting for a durable decision',
          );
      },
      'persistence',
    );
    this.doc.on('update', this.capture);
  }
  private capture = (update: Uint8Array): void => {
    if (this.destroyed) return;
    if (this.atomic) {
      this.atomic.updates.push(update.slice());
      this.atomic.bytes += update.byteLength;
    } else {
      this.direct.push(update.slice());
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
      error || pendingBytes >= MAX_PENDING_BYTES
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
  assertCanCaptureBytes(bytes: number): void {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      this.getSnapshot().pendingBytes + bytes > MAX_PENDING_BYTES
    )
      throw new LocalMutationDeniedError(
        'This operation exceeds the local pending-data limit',
      );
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
    this.doc.off('update', this.capture);
    this.releaseGuard?.();
    this.queue.dispose();
    this.listeners.clear();
  }
}
