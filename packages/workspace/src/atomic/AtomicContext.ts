import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import type { LocalOrigin } from '@repo/engine/scene';
import { NetworkUpdateBuffer } from './NetworkUpdateBuffer';
import { PersistenceBuffer } from './PersistenceBuffer';
import type { OutboundUpdateBroadcaster } from './types';

/**
 * Per-action state for one open atomic action. Created when `doc.atomic`
 * opens a top-level context; lives only until commit or rollback. The class
 * orchestrates the existing `Undo` class plus the two real buffers
 * (`NetworkUpdateBuffer` and `PersistenceBuffer`). No bespoke wrapping of
 * `Undo` — we use `doc.undo.*` directly.
 *
 * Lifecycle:
 *
 *   open()      stopCapturing + addTrackedOrigin + record baseline +
 *               subscribe to stack-item-added for label stamping +
 *               activate buffers
 *   commit()    stamp label on any unlabeled items above baseline +
 *               unsubscribe handler + flush buffers + removeTrackedOrigin
 *   rollback()  undo() loop until baseline (buffers stay active so inverse
 *               Yjs updates are captured) + clearRedo + discard buffers +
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
  readonly label: string;
  readonly localOrigin: LocalOrigin;
  baselineUndoStackLen = 0;
  private readonly doc: WorkspaceDoc;
  private readonly networkBuffer: NetworkUpdateBuffer;
  private readonly persistenceBuffer: PersistenceBuffer;
  private unsubscribeStackItem: (() => void) | null = null;

  constructor(
    label: string,
    doc: WorkspaceDoc,
    broadcaster: OutboundUpdateBroadcaster | null = null,
    origin: LocalOrigin = { kind: 'local', label, host: doc },
  ) {
    this.label = label;
    this.doc = doc;
    this.localOrigin = origin;
    this.networkBuffer = new NetworkUpdateBuffer(doc.ydoc, broadcaster, doc);
    this.persistenceBuffer = new PersistenceBuffer();
  }

  open(): void {
    // Track each state mutation so we can unwind cleanly on partial failure.
    // Without this, a throw from any step past addTrackedOrigin would leave
    // doc.undo with our LocalOrigin still tracked + the listener still
    // attached, breaking subsequent atomic actions.
    let trackedOriginAdded = false;
    let listenerAttached = false;
    let networkOpened = false;
    try {
      this.doc.undo.stopCapturing();
      this.doc.undo.addTrackedOrigin(this.localOrigin);
      trackedOriginAdded = true;
      this.baselineUndoStackLen = this.doc.undo.undoStackLength;
      // Subscribe to label any undo stack items created during this window.
      // The built-in Undo listener runs first; we fill in the label only when
      // the item was left unlabeled (i.e. the write used the WorkspaceDoc
      // origin rather than a LocalOrigin with a label).
      this.unsubscribeStackItem = this.doc.undo.on('stack-item-added', (event) => {
        if (!event.stackItem.meta.has('label')) {
          event.stackItem.meta.set('label', this.label);
        }
        if (!event.stackItem.meta.has('origin')) {
          event.stackItem.meta.set('origin', this.localOrigin);
        }
      });
      listenerAttached = true;
      this.networkBuffer.open();
      networkOpened = true;
      this.persistenceBuffer.open();
    } catch (e) {
      // Unwind in reverse order of mutation.
      if (networkOpened) this.networkBuffer.discard();
      if (listenerAttached && this.unsubscribeStackItem) {
        this.unsubscribeStackItem();
        this.unsubscribeStackItem = null;
      }
      if (trackedOriginAdded) this.doc.undo.removeTrackedOrigin(this.localOrigin);
      throw e;
    }
  }

  commit(): void {
    // Every cleanup step must run even if an earlier one throws, otherwise
    // the context leaves the doc with our origin still in trackedOrigins or
    // the listener still attached — poisoning subsequent atomic actions.
    // We collect errors and rethrow the first at the end.
    let firstError: unknown;
    const step = (fn: () => void) => { try { fn(); } catch (e) { firstError ??= e; } };
    step(() => this.releaseListener());
    step(() => this.networkBuffer.commit());
    step(() => this.persistenceBuffer.commit());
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
  }

  rollback(): void {
    // Buffers stay active during undo() so inverse Yjs updates are captured
    // alongside the originals; both are discarded together so peers/IDB
    // never see any byte from the failed atomic. Same collect-errors pattern
    // as commit() — every cleanup step runs even on partial failure.
    let firstError: unknown;
    const step = (fn: () => void) => { try { fn(); } catch (e) { firstError ??= e; } };
    step(() => {
      while (this.doc.undo.undoStackLength > this.baselineUndoStackLen) {
        this.doc.undo.undo();
      }
    });
    // TODO(rollback-redo-baseline): clearRedo() wipes the WHOLE redo stack,
    // including entries the user accumulated BEFORE this atomic ran. In
    // practice mostly harmless because Yjs auto-clears the redo stack on
    // any new tracked write — so if fn wrote anything before throwing, the
    // user's pre-existing redo was already gone. Corner case where it
    // bites: fn throws BEFORE any tracked write (e.g. early precondition
    // check). User's redo history dies for nothing.
    step(() => this.doc.undo.clearRedo());
    step(() => this.networkBuffer.discard());
    step(() => this.persistenceBuffer.discard());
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
    if (firstError) throw firstError;
  }

  private releaseListener(): void {
    if (this.unsubscribeStackItem) {
      this.unsubscribeStackItem();
      this.unsubscribeStackItem = null;
    }
  }
}
