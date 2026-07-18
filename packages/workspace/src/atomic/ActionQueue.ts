/**
 * Serial queue: at most one task runs at a time. Subsequent `enqueue` calls
 * wait for the previous task to settle (resolve or reject) before starting.
 *
 * New tasks append to a Promise chain via `.then(...)`; failures of one task
 * are caught at the chain level so the next task is unblocked. A private
 * pending count lets synchronous history commands keep their immediate
 * behavior when the queue is idle and serialize when it is occupied.
 *
 * Reentrancy bypass is NOT implemented here. Callers (see `attachAtomic`)
 * check their own re-entry condition (e.g. `activeAtomic !== null`) and
 * skip the queue entirely when reentrant. The queue exists to serialize
 * top-level work.
 */
export class ActionQueue {
  /** Promise chain. Always settled or pending; never thrown. */
  private chain: Promise<unknown> = Promise.resolve();
  private pending = 0;

  /**
   * Append a task to the queue. Returns a Promise that resolves with `fn`'s
   * return value (or rejects with `fn`'s thrown error) once the task runs.
   */
  enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
    this.pending += 1;
    const run = async (): Promise<T> => {
      try {
        return await fn();
      } finally {
        this.pending -= 1;
      }
    };
    const next = this.chain.then(run, run);
    // `chain` advances on either outcome; we swallow rejection on the
    // chain (not on `next` — caller still sees the error).
    this.chain = next.catch(() => {});
    return next as Promise<T>;
  }

  /**
   * Run a synchronous history command immediately when no action is queued,
   * otherwise serialize it behind the current work. Immediate execution keeps
   * the normal undo/redo API synchronous while the returned promise makes the
   * contended case observable.
   */
  runSyncOrEnqueue<T>(fn: () => T): Promise<T> {
    if (this.pending > 0) return this.enqueue(fn);
    try {
      return Promise.resolve(fn());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /** Resolves when the queue becomes empty (last queued task settles). */
  async awaitIdle(): Promise<void> {
    await this.chain;
  }
}
