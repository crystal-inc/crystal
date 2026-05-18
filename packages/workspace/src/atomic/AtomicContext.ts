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
  private readonly baseUndo: (() => void) | null;
  private unsubscribeStackItem: (() => void) | null = null;

  constructor(
    label: string,
    doc: WorkspaceDoc,
    broadcaster: OutboundUpdateBroadcaster | null = null,
    /** Direct (un-patched) undo function. `attachAtomic` captures the base
     *  method before monkey-patching `doc.undo.undo` for the queue, then
     *  passes it here so rollback can undo synchronously without re-entering
     *  the queue and causing an infinite loop. */
    baseUndo: (() => void) | null = null,
  ) {
    this.label = label;
    this.doc = doc;
    this.baseUndo = baseUndo;
    this.localOrigin = { kind: 'local', label, host: doc };
    this.networkBuffer = new NetworkUpdateBuffer(doc.ydoc, broadcaster, doc);
    this.persistenceBuffer = new PersistenceBuffer();
  }

  open(): void {
    this.doc.undo.stopCapturing();
    this.doc.undo.addTrackedOrigin(this.localOrigin);
    this.baselineUndoStackLen = this.doc.undo.undoStackLength;
    // Subscribe to label any undo stack items created during this window.
    // The built-in Undo listener runs first; we fill in the label only when
    // the item was left unlabeled (i.e. the write used the WorkspaceDoc
    // origin rather than a LocalOrigin with a label).
    this.unsubscribeStackItem = this.doc.undo.on('stack-item-added', (event) => {
      if (!event.stackItem.meta.has('label')) {
        event.stackItem.meta.set('label', this.label);
      }
    });
    this.networkBuffer.open();
    this.persistenceBuffer.open();
  }

  commit(): void {
    if (this.unsubscribeStackItem) {
      this.unsubscribeStackItem();
      this.unsubscribeStackItem = null;
    }
    this.networkBuffer.commit();
    this.persistenceBuffer.commit();
    this.doc.undo.removeTrackedOrigin(this.localOrigin);
  }

  rollback(): void {
    // Buffers stay active during undo() so inverse Yjs updates are captured
    // alongside the originals; both are discarded together so peers/IDB
    // never see any byte from the failed atomic.
    // Use baseUndo (pre-patch) when available so the loop doesn't re-enter
    // the ActionQueue — the queue-patched doc.undo.undo() is async and would
    // cause undoStackLength to never decrease, producing an infinite loop.
    const doUndo = this.baseUndo ?? (() => this.doc.undo.undo());
    while (this.doc.undo.undoStackLength > this.baselineUndoStackLen) {
      doUndo();
    }
    this.doc.undo.clearRedo();
    this.networkBuffer.discard();
    this.persistenceBuffer.discard();
    if (this.unsubscribeStackItem) {
      this.unsubscribeStackItem();
      this.unsubscribeStackItem = null;
    }
    this.doc.undo.removeTrackedOrigin(this.localOrigin);
  }
}
