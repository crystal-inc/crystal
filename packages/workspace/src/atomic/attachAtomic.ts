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
 * `AtomicContext.rollback` calls `doc.undo.undo()` synchronously in a loop
 * and the async queue wrapper made `undoStackLength` not decrement in the
 * same JS task, producing an infinite loop. Today `doc.undo.undo` runs
 * immediately and can race with an in-flight atomic — rare in practice (no
 * AI UI integration yet) but real, especially before multiplayer / AI UI
 * lands.
 */
export function attachAtomic(doc: WorkspaceDoc): void {
  let activeAtomic: AtomicContext | null = null;
  const queue = new ActionQueue();

  async function runAtomic<T>(label: string, fn: () => T | Promise<T>): Promise<T> {
    const ctx = new AtomicContext(label, doc);
    // Phase 1: open. If this throws, no state was mutated and `activeAtomic`
    // was never set — surface the error directly. rolledBack=false because
    // there were no writes to revert.
    try {
      ctx.open();
    } catch (cause) {
      throw new AtomicError(label, cause, false);
    }
    // Phase 2: run + commit-or-rollback. `activeAtomic` is set AFTER open
    // succeeds (so a failed open never leaves a stale reentrancy flag), and
    // is cleared in `finally` to survive a rollback() that itself throws —
    // both paths would otherwise leak `activeAtomic` and break all future
    // top-level atomic calls (they'd take the reentrant branch indefinitely).
    activeAtomic = ctx;
    try {
      const result = await Promise.resolve(fn());
      ctx.commit();
      return result;
    } catch (cause) {
      ctx.rollback();
      throw new AtomicError(label, cause, true);
    } finally {
      activeAtomic = null;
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
