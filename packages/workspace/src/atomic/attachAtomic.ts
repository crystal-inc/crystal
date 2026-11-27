import {
  assertLocalMutationAllowed,
  type LocalOrigin,
} from '@repo/engine/scene';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import { ActionQueue } from './ActionQueue';
import { AtomicContext } from './AtomicContext';
import { AtomicError } from './AtomicError';
import {
  measureDevWork,
  devTrace,
  devTraceId,
  devTraceObjectId,
} from '@repo/shared';

type AttachedAtomic = <T>(
  label: string,
  fn: () => T | Promise<T>,
  origin?: LocalOrigin,
  hooks?: AttachedAtomicHooks,
) => Promise<T>;

interface AttachedAtomicHooks {
  readonly beforeRollback?: () => void;
}

const attachedQueues = new WeakMap<WorkspaceDoc, ActionQueue>();
/** @internal Accepted actions finish before their owning document closes. */
export async function awaitAttachedActions(doc: WorkspaceDoc): Promise<void> {
  await attachedQueues.get(doc)?.awaitIdle();
}

const attachedAtomics = new WeakMap<WorkspaceDoc, AttachedAtomic>();

/** @internal Canonical action entry used by WorkspaceActionRunner. */
export function runAttachedAtomic<T>(
  doc: WorkspaceDoc,
  label: string,
  origin: LocalOrigin,
  fn: () => T | Promise<T>,
  hooks: AttachedAtomicHooks = {},
): Promise<T> {
  const atomic = attachedAtomics.get(doc);
  if (!atomic) {
    devTrace('atomic.attached-runtime-missing', () => ({
      label,
      doc: devTraceObjectId(doc, 'doc'),
    }));
    throw new Error('Workspace atomic runtime is not attached');
  }
  devTrace('atomic.attached-run', () => ({
    label,
    doc: devTraceObjectId(doc, 'doc'),
    actionId: 'actionId' in origin ? origin.actionId : null,
  }));
  return atomic(label, fn, origin, hooks);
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
 * Undo and redo use the same queue. Atomic rollback calls the explicit
 * immediate recovery primitive because it already owns the queue.
 */
export function attachAtomic(doc: WorkspaceDoc): void {
  const runtimeId = devTraceId('atomic-runtime');
  let activeAtomic: AtomicContext | null = null;
  let activeRollbackCallbacks: Set<() => void> | null = null;
  const queue = new ActionQueue();
  attachedQueues.set(doc, queue);
  devTrace('atomic.runtime-attached', () => ({
    runtimeId,
    doc: devTraceObjectId(doc, 'doc'),
    queue: devTraceObjectId(queue, 'queue'),
  }));
  doc.undo.setHistoryActionScheduler((action) =>
    queue
      .runSyncOrEnqueue(() => {
        assertLocalMutationAllowed(doc.ydoc);
        action();
        if (doc.persistenceDurability === 'disk') return doc.flushPersistence();
      })
      .then(() => {}),
  );

  async function runAtomic<T>(
    label: string,
    fn: () => T | Promise<T>,
    origin?: LocalOrigin,
    hooks: AttachedAtomicHooks = {},
  ): Promise<T> {
    devTrace('atomic.run.begin', () => ({
      runtimeId,
      label,
      doc: devTraceObjectId(doc, 'doc'),
      actionId: origin && 'actionId' in origin ? origin.actionId : null,
    }));
    assertLocalMutationAllowed(doc.ydoc);
    const ctx = new AtomicContext(
      label,
      doc,
      null,
      origin,
      hooks.beforeRollback ?? null,
    );
    // Phase 1: open. If this throws, no state was mutated and `activeAtomic`
    // was never set — surface the error directly. rolledBack=false because
    // there were no writes to revert.
    try {
      measureDevWork(
        'atomic.open',
        () => ctx.open(),
        () => ({ runtimeId, label }),
      );
      devTrace('atomic.run.opened', () => ({ runtimeId, label }));
    } catch (cause) {
      devTrace('atomic.run.open-failed', () => ({ runtimeId, label, cause }));
      throw new AtomicError(label, cause, false);
    }
    // Phase 2: run + commit-or-rollback. `activeAtomic` is set AFTER open
    // succeeds (so a failed open never leaves a stale reentrancy flag), and
    // is cleared in `finally` to survive a rollback() that itself throws —
    // both paths would otherwise leak `activeAtomic` and break all future
    // top-level atomic calls (they'd take the reentrant branch indefinitely).
    const disk = doc.persistenceDurability === 'disk';
    const operationId = disk ? crypto.randomUUID() : '';
    let durablyCommitted = false;
    let persistenceStarted = false;
    activeAtomic = ctx;
    const rollbackCallbacks = new Set<() => void>();
    activeRollbackCallbacks = rollbackCallbacks;
    try {
      if (disk) {
        doc.beginPersistenceAtomic(operationId);
        persistenceStarted = true;
      }
      devTrace('atomic.run.body-entered', () => ({ runtimeId, label }));
      const result = await Promise.resolve(
        measureDevWork('atomic.body-sync', fn, () => ({ runtimeId, label })),
      );
      devTrace('atomic.run.body-resolved', () => ({ runtimeId, label }));
      if (disk) await doc.preparePersistenceCommit();
      assertLocalMutationAllowed(doc.ydoc);
      measureDevWork(
        'atomic.commit',
        () => (disk ? ctx.prepareCommit() : ctx.commit()),
        () => ({ runtimeId, label }),
      );
      if (disk) {
        activeAtomic = null;
        activeRollbackCallbacks = null;
        const receipt = await doc.finishPersistenceAtomic(
          operationId,
          'commit',
        );
        durablyCommitted = receipt !== null;
        ctx.finalizeCommit();
      }
      devTrace('atomic.run.committed', () => ({ runtimeId, label }));
      return result;
    } catch (cause) {
      devTrace('atomic.run.body-or-commit-failed', () => ({
        runtimeId,
        label,
        cause,
      }));
      if (durablyCommitted) throw new AtomicError(label, cause, false);
      let rollbackFailure: unknown;
      try {
        ctx.rollback(() => {
          // Compensation mirrors nested resource acquisition: the most recently registered
          // sidecar observed state produced by earlier registrations, so it must unwind first.
          // Keep the Set for idempotent registrations (for example WorkspacePage's stable
          // empty-canvas callback), but consume its insertion order as a stack.
          for (const callback of [...rollbackCallbacks].reverse()) callback();
        });
      } catch (rollbackCause) {
        rollbackFailure = rollbackCause;
      }
      try {
        if (persistenceStarted)
          await doc.finishPersistenceAtomic(operationId, 'rollback');
      } catch (failure) {
        rollbackFailure ??= failure;
      }
      devTrace('atomic.run.rolled-back', () => ({ runtimeId, label }));
      throw new AtomicError(
        label,
        cause,
        rollbackFailure === undefined,
        rollbackFailure === undefined ? [] : [rollbackFailure],
      );
    } finally {
      activeAtomic = null;
      activeRollbackCallbacks = null;
      ctx.releaseOutboundHold();
      devTrace('atomic.run.finished', () => ({ runtimeId, label }));
    }
  }

  const atomic: AttachedAtomic = <T>(
    label: string,
    fn: () => T | Promise<T>,
    origin?: LocalOrigin,
    hooks: AttachedAtomicHooks = {},
  ): Promise<T> => {
    if (activeAtomic !== null) {
      devTrace('atomic.reentrant-bypass', () => ({ runtimeId, label }));
      // Reentrant inner call — bypass queue, run fn directly so its writes
      // flow into the outer atomic. Promise.resolve wraps sync results so
      // the signature stays Promise<T>.
      assertLocalMutationAllowed(doc.ydoc);
      return Promise.resolve(fn());
    }
    devTrace('atomic.queued', () => ({ runtimeId, label }));
    return queue.enqueue(() => runAtomic(label, fn, origin, hooks));
  };
  attachedAtomics.set(doc, atomic);
  doc.atomic = (label, fn) => atomic(label, fn);
  doc.hasActiveAtomicScope = () => activeAtomic !== null;
  doc.registerAtomicRollback = (callback) => {
    if (activeAtomic === null || activeRollbackCallbacks === null) return false;
    activeRollbackCallbacks.add(callback);
    return true;
  };

  // --- ephemeral (async, untracked) -----------------------------------------
  // The async counterpart of `doc.ephemeralLive`. SceneGraph mutations
  // route through `transact(ydoc, workspaceDoc, …)` — i.e. the WorkspaceDoc
  // instance is the (single) tracked origin. To make an entire ASYNC body
  // untracked we can't keep one Yjs transaction open across `await`s; instead
  // we drop the WorkspaceDoc from history's tracked origins for the
  // duration of the call, so every write inside (sync slice or post-await) is
  // ignored by the manager. A depth counter keeps overlapping ephemerals
  // (ephemeral bypasses the ActionQueue, so concurrency is possible) from
  // re-tracking the origin while another is still in flight.
  let ephemeralDepth = 0;
  // Surface the overlap hazard at most once per doc — a multi-tick gesture that
  // overlaps an atomic would otherwise log on every pointermove.
  let warnedEphemeralOverlap = false;

  async function runEphemeral<T>(fn: () => T | Promise<T>): Promise<T> {
    assertLocalMutationAllowed(doc.ydoc);
    if (ephemeralDepth === 0) {
      // NON-FATAL hazard, surfaced in EVERY env: `atomic` writes route through the
      // SAME WorkspaceDoc origin that ephemeral removes from trackedOrigins, so an
      // atomic write landing during this open ephemeral window silently misses the
      // undo stack. We don't throw (a stray overlap must not break a live edit)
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
