import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import { ActionQueue } from './ActionQueue';
import { AtomicContext } from './AtomicContext';
import { AtomicError } from './AtomicError';
import type { LocalOrigin } from '@repo/engine/scene';

type AttachedAtomic = <T>(
  label: string,
  fn: () => T | Promise<T>,
  origin?: LocalOrigin,
) => Promise<T>;

const attachedAtomics = new WeakMap<WorkspaceDoc, AttachedAtomic>();

/** @internal Canonical action entry used by WorkspaceActionRunner. */
export function runAttachedAtomic<T>(
  doc: WorkspaceDoc,
  label: string,
  origin: LocalOrigin,
  fn: () => T | Promise<T>,
): Promise<T> {
  const atomic = attachedAtomics.get(doc);
  if (!atomic) {
    throw new Error('Workspace atomic runtime is not attached');
  }
  return atomic(label, fn, origin);
}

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

  async function runAtomic<T>(
    label: string,
    fn: () => T | Promise<T>,
    origin?: LocalOrigin,
  ): Promise<T> {
    const ctx = new AtomicContext(label, doc, null, origin);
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

  const atomic: AttachedAtomic = <T>(
    label: string,
    fn: () => T | Promise<T>,
    origin?: LocalOrigin,
  ): Promise<T> => {
    if (activeAtomic !== null) {
      // Reentrant inner call — bypass queue, run fn directly so its writes
      // flow into the outer atomic. Promise.resolve wraps sync results so
      // the signature stays Promise<T>.
      return Promise.resolve(fn());
    }
    return queue.enqueue(() => runAtomic(label, fn, origin));
  };
  attachedAtomics.set(doc, atomic);
  doc.atomic = (label, fn) => atomic(label, fn);

  // --- ephemeral (async, untracked) -----------------------------------------
  // The async counterpart of `doc.ephemeralLive`. SceneGraph mutations
  // route through `transact(ydoc, workspaceDoc, …)` — i.e. the WorkspaceDoc
  // instance is the (single) tracked origin. To make an entire ASYNC body
  // untracked we can't keep one Yjs transaction open across `await`s; instead
  // we drop the WorkspaceDoc from `Y.UndoManager.trackedOrigins` for the
  // duration of the call, so every write inside (sync slice or post-await) is
  // ignored by the manager. A depth counter keeps overlapping ephemerals
  // (ephemeral bypasses the ActionQueue, so concurrency is possible) from
  // re-tracking the origin while another is still in flight.
  let ephemeralDepth = 0;
  // Surface the overlap hazard at most once per doc — a multi-tick gesture that
  // overlaps an atomic would otherwise log on every pointermove.
  let warnedEphemeralOverlap = false;

  async function runEphemeral<T>(fn: () => T | Promise<T>): Promise<T> {
    if (ephemeralDepth === 0) {
      // NON-FATAL hazard, surfaced in EVERY env: `atomic` writes route through the
      // SAME WorkspaceDoc origin that ephemeral removes from trackedOrigins, so an
      // atomic write landing during this open ephemeral window silently misses the
      // undo stack. We don't throw (a stray overlap must not break a live gesture)
      // and don't serialize (that shares the reverted undo-queue hazard) — but in
      // production this loss is otherwise INVISIBLE, so log it once so a real
      // overlap is diagnosable from a user report.
      if (activeAtomic !== null && !warnedEphemeralOverlap) {
        warnedEphemeralOverlap = true;
        console.error(
          '[workspace] ephemeral() started while an atomic is in flight — its writes may be dropped from undo history',
        );
      }
      doc.undo.removeTrackedOrigin(doc);
    }
    ephemeralDepth += 1;
    try {
      return await Promise.resolve(fn());
    } finally {
      ephemeralDepth -= 1;
      if (ephemeralDepth === 0) {
        // Re-arm tracking and force a coalesce boundary so the next tracked
        // write opens its own stack item rather than merging (via the 500ms
        // captureTimeout) with anything that landed during the ephemeral.
        doc.undo.addTrackedOrigin(doc);
        doc.undo.stopCapturing();
      }
    }
  }

  doc.ephemeral = <T>(fn: () => T | Promise<T>): Promise<T> => runEphemeral(fn);
}
