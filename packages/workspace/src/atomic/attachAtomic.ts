import { transact } from '@repo/engine/scene';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import type { UndoStackItem } from '../undo/Undo';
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

  // --- atomicLive (sync, tracked, labeled, coalescing) -------------------------
  // The write path for LIVE per-frame edits (property scrubs, multi-select
  // fan-out). Synchronous (no ActionQueue lag) and undo-tracked like a bare
  // `SceneGraph.batchUpdate`, but ALSO labeled and explicitly coalescing.
  let warnedAtomicLiveOverlap = false;

  function runAtomicLive(label: string, fn: () => void): void {
    // Same latent hazard as ephemeral: atomicLive bypasses the ActionQueue, so a
    // sync write firing inside an in-flight ASYNC atomic's await-gap would
    // interleave into that action's coalescing window (wrong undo grouping).
    // Unreachable today (property edits are the only caller and never run
    // concurrently with async atomics); warned ONCE so it's diagnosable the
    // moment AI streaming edits make it reachable. Non-fatal — a live edit must
    // never break, and serializing through the queue would reintroduce the
    // async per-frame lag atomicLive exists to avoid.
    if (activeAtomic !== null && !warnedAtomicLiveOverlap) {
      warnedAtomicLiveOverlap = true;
      console.error(
        '[workspace] atomicLive() ran while an atomic is in flight — undo grouping for this edit may be wrong',
      );
    }
    // Stamp the label on the stack item this write CREATES. A live drag fires
    // atomicLive per frame; every frame within the 500ms captureTimeout MERGES
    // into the first frame's item (no stopCapturing), so only that first frame
    // emits 'stack-item-added' — the label stamped there sticks for the whole
    // coalesced entry. Mirrors AtomicContext's stamping, minus the
    // async/queue/stopCapturing machinery. The built-in Undo listener runs
    // first; we fill the label only if it left the item unlabeled (a plain
    // WorkspaceDoc-origin write), never clobbering an undo/redo-replay label.
    const manager = doc.undo.manager;
    const stamp = (event: { stackItem: UndoStackItem; origin: unknown }): void => {
      if (!event.stackItem.meta.has('label')) event.stackItem.meta.set('label', label);
    };
    manager.on('stack-item-added', stamp);
    try {
      // origin = the WorkspaceDoc (the single tracked origin every SceneGraph
      // write uses), so this is undo-tracked and nested graph mutations flatten
      // into one transaction / one shadow rebuild.
      transact(doc.ydoc, doc, fn);
    } finally {
      manager.off('stack-item-added', stamp);
    }
  }

  doc.atomicLive = (label: string, fn: () => void): void => runAtomicLive(label, fn);
}
