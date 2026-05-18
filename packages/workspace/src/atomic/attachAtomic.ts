import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import { ActionQueue } from './ActionQueue';
import { AtomicContext } from './AtomicContext';
import { AtomicError } from './AtomicError';

/**
 * Installs `.atomic(label, fn)` on a `WorkspaceDoc`. Wraps the existing
 * `doc.undo.undo` and `doc.undo.redo` so user undo/redo calls enter the
 * same queue as atomic actions — preventing races where Cmd+Z fires while
 * a long async atomic is still in flight.
 *
 * Reentrant inner calls (atomic from within another atomic's fn) BYPASS the
 * queue and run `fn` directly; their writes flow into the outer atom under
 * the outer's label. See §6 of the design spec for the full table.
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

  // Queue-wrap undo/redo so they never race against an in-flight atomic.
  // We monkey-patch the existing methods rather than introducing new ones
  // because every existing caller already uses `doc.undo.undo()` /
  // `doc.undo.redo()`.
  const baseUndo = doc.undo.undo.bind(doc.undo);
  const baseRedo = doc.undo.redo.bind(doc.undo);
  doc.undo.undo = (): void => {
    void queue.enqueue(() => { baseUndo(); });
  };
  doc.undo.redo = (): void => {
    void queue.enqueue(() => { baseRedo(); });
  };
}
