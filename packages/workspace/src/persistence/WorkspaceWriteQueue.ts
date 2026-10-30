import {
  WorkspaceWriteError,
  type WorkspaceJournal,
  type WorkspaceWriteReceipt,
  type WorkspaceWriteStatus,
} from './types';

type Write = {
  input: Parameters<WorkspaceJournal['append']>[0];
  retain: boolean;
  unknown: boolean;
  resolve(receipt: WorkspaceWriteReceipt): void;
  reject(error: Error): void;
};
/** Exact provider lifetime; ordered canonical pending work, never a derived cache. */
export class WorkspaceWriteQueue {
  private readonly writes: Write[] = [];
  private readonly listeners = new Set<() => void>();
  private running = false;
  private error: Error | null = null;
  private pendingBytes = 0;
  private disposed = false;
  private snapshot: WorkspaceWriteStatus = {
    phase: 'ready',
    pendingBytes: 0,
    error: null,
  };
  private readonly journal: WorkspaceJournal;
  constructor(journal: WorkspaceJournal) {
    this.journal = journal;
  }
  getSnapshot = (): WorkspaceWriteStatus => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(): void {
    this.snapshot = Object.freeze({
      phase: this.error ? 'blocked' : this.writes.length ? 'writing' : 'ready',
      pendingBytes: this.pendingBytes,
      error: this.error,
    });
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* A view observer cannot undo disk publication. */
      }
    }
  }
  append(
    input: Write['input'],
    retainOnFailure = true,
  ): Promise<WorkspaceWriteReceipt> {
    if (this.disposed)
      return Promise.reject(
        new WorkspaceWriteError('not-committed', 'Journal is closed'),
      );
    const promise = new Promise<WorkspaceWriteReceipt>((resolve, reject) => {
      this.writes.push({
        input: { ...input, update: input.update.slice() },
        retain: retainOnFailure,
        unknown: false,
        resolve,
        reject,
      });
    });
    this.pendingBytes += input.update.byteLength;
    this.publish();
    void this.drain();
    return promise;
  }
  private async drain(recover = false): Promise<void> {
    if (this.running || this.disposed || (this.error && !recover)) return;
    this.running = true;
    this.error = null;
    this.publish();
    try {
      while (this.writes.length && !this.disposed) {
        const write = this.writes[0]!;
        try {
          const resolved = write.unknown
            ? await this.journal.resolveReceipt(write.input.operationId)
            : null;
          const receipt = resolved ?? (await this.journal.append(write.input));
          if (
            receipt.operationId !== write.input.operationId ||
            !/^[1-9][0-9]*$/.test(receipt.sequence)
          )
            throw new WorkspaceWriteError('unknown', 'Invalid durable receipt');
          this.writes.shift();
          this.pendingBytes -= write.input.update.byteLength;
          write.resolve(receipt);
          this.publish();
        } catch (cause) {
          const error =
            cause instanceof WorkspaceWriteError
              ? cause
              : new WorkspaceWriteError(
                  'unknown',
                  'Could not determine the durable write outcome',
                  { cause },
                );
          write.unknown ||= error.outcome === 'unknown';
          if (!write.unknown && !write.retain) {
            this.writes.shift();
            this.pendingBytes -= write.input.update.byteLength;
            write.reject(error);
          }
          this.error = error;
          this.publish();
          return;
        }
      }
    } finally {
      this.running = false;
    }
  }
  async flush(): Promise<void> {
    await this.drain(true);
    if (this.error) throw this.error;
    if (this.writes.length) {
      await new Promise<void>((resolve, reject) => {
        const stop = this.subscribe(() => {
          if (this.snapshot.phase === 'blocked') {
            stop();
            reject(this.snapshot.error);
          } else if (this.snapshot.phase === 'ready') {
            stop();
            resolve();
          }
        });
      });
    }
    await this.journal.flush();
  }
  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}
