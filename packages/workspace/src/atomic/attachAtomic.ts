import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import { ActionQueue } from './ActionQueue';
import { AtomicContext } from './AtomicContext';
import { AtomicError } from './AtomicError';

/**
 * Installs `.atomic(label, fn)` on a `WorkspaceDoc`. Serializes top-level
 * atomic actions via an `ActionQueue` so concurrent callers (e.g. via
 * `Promise.all`) never overlap.
 *
 * Reentrant inner calls (atomic from within another atomic's fn) BYPASS the
 * queue and run `fn` directly; their writes flow into the outer atom under
 * the outer's label. See §6 of the design spec for the full table.
 *
 * TODO(queue-protect-undo): the original design also queue-wrapped
 * `doc.undo.undo` / `doc.undo.redo` so user `Cmd+Z` couldn't run while an
 * atomic is mid-flight. That wrapping was reverted because
 * `AtomicContext.rollback` calls `doc.undo.undo()` synchronously in a loop —
 * the queued (async) wrapper made `undoStackLength` not decrement in the
 * same JS task, producing an infinite loop. Re-introducing the wrapping
 * needs either (a) a way for the rollback loop to bypass the queue
 * (separate "base" undo handle threaded through `AtomicContext`), or
 * (b) restructuring rollback to be async-aware. Until then, `doc.undo.undo`
 * runs immediately and can race with an in-flight atomic — rare in practice
 * today (no AI UI integration yet) but worth fixing before multiplayer / AI
 * UI lands.
 */
export function attachAtomic(doc: WorkspaceDoc): void {
  let activeAtomic: AtomicContext | null = null;
  const queue = new ActionQueue();

  async function runAtomic<T>(label: string, fn: () => T | Promise<T>): Promise<T> {
    const ctx = new AtomicContext(label, doc);
    activeAtomic = ctx;
    ctx.open();
    try {
      const result = await Promise.resolve(fn());
      ctx.commit();
      activeAtomic = null;
      return result;
    } catch (cause) {
      ctx.rollback();
      activeAtomic = null;
      throw new AtomicError(label, cause, true);
    }
  }

  doc.atomic = <T>(label: string, fn: () => T | Promise<T>): Promise<T> => {
    if (activeAtomic !== null) {
      // Reentrant inner call — bypass queue, run fn directly so its writes
      // flow into the outer atomic. Promise.resolve wraps sync results so
      // the signature stays Promise<T>.
      return Promise.resolve(fn());
    }
    return queue.enqueue(() => runAtomic(label, fn));
  };
}
