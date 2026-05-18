/**
 * Serial queue: at most one task runs at a time. Subsequent `enqueue` calls
 * wait for the previous task to settle (resolve or reject) before starting.
 *
 * The queue tracks its "in-flight" state via a single Promise chain — there
 * is no counter, no list of pending tasks externally visible. New tasks
 * append to the chain via `.then(...)`; failures of one task are caught at
 * the chain level so the next task is unblocked.
 *
 * Reentrancy bypass is NOT implemented here. Callers (see `attachAtomic`)
 * check their own re-entry condition (e.g. `activeAtomic !== null`) and
 * skip the queue entirely when reentrant. The queue exists to serialize
 * top-level work.
 */
export class ActionQueue {
  /** Promise chain. Always settled or pending; never thrown. */
  private chain: Promise<unknown> = Promise.resolve();

  /**
   * Append a task to the queue. Returns a Promise that resolves with `fn`'s
   * return value (or rejects with `fn`'s thrown error) once the task runs.
   */
  enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
    const next = this.chain.then(
      () => Promise.resolve(fn()),
      () => Promise.resolve(fn()), // previous failure does not block us
    );
    // `chain` advances on either outcome; we swallow rejection on the
    // chain (not on `next` — caller still sees the error).
    this.chain = next.catch(() => {});
    return next as Promise<T>;
  }

  /** Resolves when the queue becomes empty (last queued task settles). */
  async awaitIdle(): Promise<void> {
    await this.chain;
  }
}
