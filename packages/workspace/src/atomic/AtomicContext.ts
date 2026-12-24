import { runLocalMutationRollback } from '@repo/engine/scene';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { LocalOrigin } from '@repo/engine/scene';
import { NetworkUpdateBuffer } from './NetworkUpdateBuffer';
import type { OutboundUpdateBroadcaster } from './types';
import type { AtomicHistoryScope } from '../undo/Undo';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';

/**
 * Per-action state for one open atomic action. Created when `doc.atomic`
 * opens a top-level context; lives only until commit or rollback. The class
 * orchestrates the document's `Undo` and the outbound network buffer.
 *
 * Lifecycle:
 *
 *   open()      stopCapturing + open the history scope (detaches redo; the
 *               action's entries take its label and origin) +
 *               addTrackedOrigin + activate the network buffer
 *   commit()    removeTrackedOrigin + stopCapturing + settle the scope
 *               (detached redo is dropped) + flush network
 *   rollback()  history inverts the action's own recorded steps and restores
 *               the detached redo (see `HistoryManager.rollbackScope`: theirs
 *               wins, and content other writers wrote during the action into
 *               what it created survives) + discard network +
 *               removeTrackedOrigin + stopCapturing
 */
export class AtomicContext {
  private readonly debugId = devTraceId('atomic-context');
  readonly label: string;
  readonly localOrigin: LocalOrigin;
  baselineUndoStackLen = 0;
  private readonly doc: WorkspaceDoc;
  private readonly networkBuffer: NetworkUpdateBuffer;
  private historyScope: AtomicHistoryScope | null = null;
  private releaseGeometryOrigin: (() => void) | null = null;
  /** Releases the store's outbound hold: the action leaves as one batch. */
  private releaseOutbound: ReturnType<
    WorkspaceDoc['holdOutboundForAtomic']
  > | null = null;
  private readonly beforeRollback: (() => void) | null;

  constructor(
    label: string,
    doc: WorkspaceDoc,
    broadcaster: OutboundUpdateBroadcaster | null = null,
    origin: LocalOrigin = { kind: 'local', label, host: doc },
    beforeRollback: (() => void) | null = null,
  ) {
    this.label = label;
    this.doc = doc;
    this.localOrigin = origin;
    this.networkBuffer = new NetworkUpdateBuffer(doc.ydoc, broadcaster, doc);
    this.beforeRollback = beforeRollback;
    devTrace('atomic-context.created', () => ({
      contextId: this.debugId,
      label,
      doc: devTraceObjectId(doc, 'doc'),
      originKind: origin.kind,
    }));
  }

  open(): void {
    devTrace('atomic-context.open.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Track each state mutation so we can unwind cleanly on partial failure.
    // Without this, a throw from any step past addTrackedOrigin would leave
    // doc.undo with our LocalOrigin still tracked + the listener still
    // attached, breaking subsequent atomic actions.
    let trackedOriginAdded = false;
    let networkOpened = false;
    try {
      this.releaseGeometryOrigin = this.doc.registerAuthoredGeometryOrigin(
        this.localOrigin,
      );
      this.doc.undo.stopCapturing();
      this.historyScope = this.doc.undo.beginAtomicScope(
        this.label,
        this.localOrigin,
      );
      this.doc.undo.addTrackedOrigin(this.localOrigin);
      trackedOriginAdded = true;
      this.baselineUndoStackLen = this.doc.undo.undoStackLength;
      this.networkBuffer.open();
      networkOpened = true;
      this.releaseOutbound =
        this.doc.holdOutboundForAtomic?.(this.historyScope) ?? null;
      devTrace('atomic-context.open.end', () => ({
        contextId: this.debugId,
        label: this.label,
        baselineUndoStackLen: this.baselineUndoStackLen,
      }));
    } catch (e) {
      devTrace('atomic-context.open.failed', () => ({
        contextId: this.debugId,
        label: this.label,
        error: e,
      }));
      this.releaseGeometryOrigin?.();
      this.releaseGeometryOrigin = null;
      this.releaseOutbound?.();
      this.releaseOutbound = null;
      // Unwind in reverse order of mutation.
      if (networkOpened) this.networkBuffer.discard();
      if (trackedOriginAdded)
        this.doc.undo.removeTrackedOrigin(this.localOrigin);
      if (this.historyScope) {
        this.doc.undo.rollbackAtomicScope(this.historyScope, false);
        this.historyScope = null;
      }
      throw e;
    }
  }

  commit(): void {
    this.prepareCommit();
    this.finalizeCommit();
  }

  prepareCommit(): void {
    devTrace('atomic-context.commit.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      baselineUndoStackLen: this.baselineUndoStackLen,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Every cleanup step must run even if an earlier one throws, otherwise
    // the context leaves the doc with our origin still in trackedOrigins or
    // the listener still attached, poisoning subsequent atomic actions.
    // We collect errors and rethrow the first at the end.
    let firstError: unknown;
    const step = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        firstError ??= e;
      }
    };
    step(() => this.releaseGeometryOrigin?.());
    this.releaseGeometryOrigin = null;
    step(() => this.doc.undo.removeTrackedOrigin(this.localOrigin));
    // Boundary AFTER the atomic too, not just before. History merges
    // writes within the capture window (500ms) regardless of origin,
    // without this, a typing burst that lands right after a labelled
    // atomic would coalesce into the same stack item as the atomic, so
    // cmd+z would revert "Enter editing + first few characters" together.
    // The pre-open `stopCapturing` (in `open()`) handles the inverse
    // direction (no merge of prior writes INTO this atomic).
    step(() => this.doc.undo.stopCapturing());
    if (firstError) throw firstError;
  }

  finalizeCommit(): void {
    if (this.historyScope) {
      this.doc.undo.commitAtomicScope(this.historyScope);
      this.historyScope = null;
    }
    // Flush only after every reversible local commit step has succeeded.
    // Until this point attachAtomic can still run rollback(), restore any
    // action sidecars, and discard both forward and inverse Yjs updates
    // without leaking a partial action to collaborators.
    try {
      this.networkBuffer.commit();
    } finally {
      this.releaseOutbound?.();
      this.releaseOutbound = null;
    }
    devTrace('atomic-context.commit.end', () => ({
      contextId: this.debugId,
      label: this.label,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
  }

  /** Release the outbound hold if commit or rollback did not: it never outlives the action. */
  releaseOutboundHold(): void {
    const release = this.releaseOutbound;
    this.releaseOutbound = null;
    release?.();
  }

  rollback(reconcileUntrackedMetadata?: () => void): void {
    runLocalMutationRollback(this.doc.ydoc, () =>
      this.rollbackWithin(reconcileUntrackedMetadata),
    );
  }

  private rollbackWithin(reconcileUntrackedMetadata?: () => void): void {
    devTrace('atomic-context.rollback.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      baselineUndoStackLen: this.baselineUndoStackLen,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Network capture stays active during undo() so inverse Yjs updates are
    // captured alongside the originals, then discarded together. Same
    // collect-errors pattern as commit(): every cleanup step runs even on
    // partial failure.
    const errors: unknown[] = [];
    const step = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        errors.push(e);
      }
    };
    if (this.beforeRollback) step(this.beforeRollback);
    // One compensation pass over the action's own recorded steps, in their
    // causal order; network capture stays active so the inverse updates are
    // discarded together with the originals.
    step(() => {
      if (!this.historyScope) return;
      const scope = this.historyScope;
      this.historyScope = null;
      this.doc.undo.rollbackAtomicScope(scope);
    });
    if (reconcileUntrackedMetadata) step(reconcileUntrackedMetadata);
    step(() => this.networkBuffer.discard());
    // A compact inverse may now be stale: a peer could have written the
    // same field while the action was held. Withdraw the action locally.
    step(() => {
      this.releaseOutbound?.('rollback');
      this.releaseOutbound = null;
    });
    step(() => this.releaseGeometryOrigin?.());
    this.releaseGeometryOrigin = null;
    step(() => this.doc.undo.removeTrackedOrigin(this.localOrigin));
    // Mirror `commit()`'s post-step boundary: a tracked write landing
    // within the capture window of the rollback must not coalesce into the
    // user's pre-atomic entry.
    step(() => this.doc.undo.stopCapturing());
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Atomic rollback cleanup failed');
    }
    devTrace('atomic-context.rollback.end', () => ({
      contextId: this.debugId,
      label: this.label,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
  }
}
