import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import type { LocalOrigin } from '@repo/engine/scene';
import { NetworkUpdateBuffer } from './NetworkUpdateBuffer';
import type { OutboundUpdateBroadcaster } from './types';
import type { AtomicRedoScope } from '../undo/Undo';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';

/**
 * Per-action state for one open atomic action. Created when `doc.atomic`
 * opens a top-level context; lives only until commit or rollback. The class
 * orchestrates the existing `Undo` class and outbound network buffer.
 *
 * Lifecycle:
 *
 *   open()      stopCapturing + addTrackedOrigin + record baseline +
 *               subscribe to stack-item-added for label stamping +
 *               preserve prior redo + activate the network buffer
 *   commit()    stamp label on any unlabeled items above baseline +
 *               unsubscribe handler + removeTrackedOrigin + flush network
 *   rollback()  undo() loop until baseline (network capture stays active) +
 *               restore prior redo + discard network +
 *               unsubscribe handler + removeTrackedOrigin
 *
 * Label stamping: writes made via `sceneGraph.*` methods use the
 * WorkspaceDoc as their Yjs transaction origin (not our localOrigin), so
 * the Undo class's built-in stack-item-added listener cannot attach the
 * atomic label from the origin. We subscribe to the same event and stamp
 * the label ourselves on any item that the built-in listener left unlabeled.
 * This is safe because the built-in listener runs first (registered earlier
 * in the Undo constructor); by the time our handler fires, the item's meta
 * reflects whatever the built-in listener wrote (or nothing, if the origin
 * had no label).
 */
export class AtomicContext {
  private readonly debugId = devTraceId('atomic-context');
  readonly label: string;
  readonly localOrigin: LocalOrigin;
  baselineUndoStackLen = 0;
  private readonly doc: WorkspaceDoc;
  private readonly networkBuffer: NetworkUpdateBuffer;
  private redoScope: AtomicRedoScope | null = null;
  private unsubscribeStackItem: (() => void) | null = null;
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
    let listenerAttached = false;
    let networkOpened = false;
    try {
      this.doc.undo.stopCapturing();
      this.redoScope = this.doc.undo.beginAtomicRedoScope();
      this.doc.undo.addTrackedOrigin(this.localOrigin);
      trackedOriginAdded = true;
      this.baselineUndoStackLen = this.doc.undo.undoStackLength;
      // Subscribe to label any undo stack items created during this window.
      // The built-in Undo listener runs first; we fill in the label only when
      // the item was left unlabeled (i.e. the write used the WorkspaceDoc
      // origin rather than a LocalOrigin with a label).
      this.unsubscribeStackItem = this.doc.undo.on(
        'stack-item-added',
        (event) => {
          if (!event.stackItem.meta.has('label')) {
            event.stackItem.meta.set('label', this.label);
          }
          if (!event.stackItem.meta.has('origin')) {
            event.stackItem.meta.set('origin', this.localOrigin);
          }
        },
      );
      listenerAttached = true;
      this.networkBuffer.open();
      networkOpened = true;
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
      // Unwind in reverse order of mutation.
      if (networkOpened) this.networkBuffer.discard();
      if (listenerAttached && this.unsubscribeStackItem) {
        this.unsubscribeStackItem();
        this.unsubscribeStackItem = null;
      }
      if (trackedOriginAdded)
        this.doc.undo.removeTrackedOrigin(this.localOrigin);
      if (this.redoScope) {
        this.doc.undo.rollbackAtomicRedoScope(this.redoScope);
        this.redoScope = null;
      }
      throw e;
    }
  }

  commit(): void {
    devTrace('atomic-context.commit.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      baselineUndoStackLen: this.baselineUndoStackLen,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Every cleanup step must run even if an earlier one throws, otherwise
    // the context leaves the doc with our origin still in trackedOrigins or
    // the listener still attached — poisoning subsequent atomic actions.
    // We collect errors and rethrow the first at the end.
    let firstError: unknown;
    const step = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        firstError ??= e;
      }
    };
    step(() => this.releaseListener());
    step(() => this.doc.undo.removeTrackedOrigin(this.localOrigin));
    // Boundary AFTER the atomic too, not just before. Y.UndoManager
    // merges writes within `captureTimeout` (500ms) regardless of origin
    // — without this, a typing burst that lands right after a labelled
    // atomic would coalesce into the same stack item as the atomic, so
    // cmd+z would revert "Enter editing + first few characters" together.
    // The pre-open `stopCapturing` (in `open()`) handles the inverse
    // direction (no merge of prior writes INTO this atomic).
    step(() => this.doc.undo.stopCapturing());
    if (firstError) throw firstError;
    if (this.redoScope) {
      this.doc.undo.commitAtomicRedoScope(this.redoScope);
      this.redoScope = null;
    }
    // Flush only after every reversible local commit step has succeeded.
    // Until this point attachAtomic can still run rollback(), restore any
    // action sidecars, and discard both forward and inverse Yjs updates
    // without leaking a partial action to collaborators.
    this.networkBuffer.commit();
    devTrace('atomic-context.commit.end', () => ({
      contextId: this.debugId,
      label: this.label,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
  }

  rollback(reconcileUntrackedMetadata?: () => void): void {
    devTrace('atomic-context.rollback.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      baselineUndoStackLen: this.baselineUndoStackLen,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Network capture stays active during undo() so inverse Yjs updates are
    // captured alongside the originals, then discarded together. Same
    // collect-errors pattern as commit() — every cleanup step runs even on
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
    step(() => {
      while (this.doc.undo.undoStackLength > this.baselineUndoStackLen) {
        this.doc.undo.undoImmediately();
      }
    });
    // Reconcile metadata that deliberately lives outside the UndoManager only
    // after tracked writes are back at the baseline, but before their buffered
    // network updates are discarded. `step` guarantees cleanup continues if a
    // reconciler fails.
    if (reconcileUntrackedMetadata) step(reconcileUntrackedMetadata);
    step(() => {
      if (!this.redoScope) return;
      this.doc.undo.rollbackAtomicRedoScope(this.redoScope);
      this.redoScope = null;
    });
    step(() => this.networkBuffer.discard());
    step(() => this.releaseListener());
    step(() => this.doc.undo.removeTrackedOrigin(this.localOrigin));
    // Mirror `commit()`'s post-step boundary: the undo-loop above pops the
    // atomic's items off the stack but leaves `Y.UndoManager.lastChange`
    // pointing at the rolled-back writes. Without this, a tracked write
    // landing within `captureTimeout` (500ms) of the rollback would
    // coalesce into the OLD top-of-stack item (the user's pre-atomic
    // action), garbling history. `stopCapturing()` resets `lastChange = 0`
    // so the next write opens its own stack item.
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

  private releaseListener(): void {
    if (this.unsubscribeStackItem) {
      this.unsubscribeStackItem();
      this.unsubscribeStackItem = null;
    }
  }
}
