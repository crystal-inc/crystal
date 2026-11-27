import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import type { UndoStackItem } from '../undo/Undo';

/**
 * Run a labeled atomic and patch arbitrary meta onto the resulting
 * history entry. Generic version of "open atomic + override
 * what the global sidecar would have stamped" — callers decide which keys
 * to write via the `patchMeta` callback.
 *
 * Why this exists: a `doc.atomic(label, fn)` produces exactly one stack
 * item per labelled action (the atomic wires `stopCapturing()` on both
 * sides so neighbouring writes never coalesce). Consumers can attach
 * out-of-band metadata to that stack item — typically per-surface state
 * the doc itself doesn't own (canvas selection, PM cursor, viewport, …).
 * The default flow is "global subscriber stamps post-write snapshot", but
 * for atomics where the post-write state isn't the right thing to restore
 * on undo, this helper lets the caller stamp meta BEFORE the global
 * subscriber gets a chance to run. The caller is also responsible for
 * any opt-out flag the global subscriber respects.
 *
 * Concrete uses:
 *   - the product's `atomicWithPreSelectionSnapshot` — selection-sidecar pre-
 *     state for editing-mode exits + empty-text cleanup atomics where the
 *     surrounding code mutates `selectedIds` AFTER the atomic body runs.
 *   - any future surface that needs "Cmd+Z restores my custom pre-write
 *     state, not the default post-write snapshot" semantics — wrap and go.
 *
 * Coordination contract:
 *   1. The `stack-item-added` listener is registered INSIDE the atomic
 *      body — not before `doc.atomic(...)` is called. `doc.atomic` is
 *      serialised through an `ActionQueue`, so registering early would
 *      mean catching a stack-item-added event from a concurrent atomic
 *      that ran ahead of ours in the queue (stamping the wrong stack
 *      item, then unsubscribing before our writes fire). Subscribing
 *      from inside the body guarantees we only see events produced by
 *      this specific atomic's writes.
 *   2. `patchMeta` fires synchronously while the stack item is on top of
 *      the undo stack. It can `meta.set(...)` any key, including opt-out
 *      flags that the global subscriber reads to skip its own writes.
 *   3. If the atomic body produces NO tracked Yjs writes, no stack item
 *      is created, and `patchMeta` is NEVER invoked. The `finally { off() }`
 *      inside the body detaches the listener whether it fired or not.
 *   4. The patch is data-driven — does NOT rely on listener-registration
 *      order relative to the global subscriber. Both fire on the same
 *      stack-item-added event; the caller patches over (or sets a skip
 *      flag for) any keys the global subscriber would otherwise stamp.
 *
 * @param doc — workspace document.
 * @param label — undo-stack label for the atomic.
 * @param patchMeta — synchronous callback that writes to the stack item's
 *   meta. Called once, with the just-added stack item's meta.
 * @param fn — the atomic body (sync or async). All Yjs writes inside
 *   become one labeled undo stack item.
 */
export async function atomicWithStackItemMeta<T>(
  doc: WorkspaceDoc,
  label: string,
  patchMeta: (meta: UndoStackItem['meta']) => void,
  fn: () => T | Promise<T>,
): Promise<T> {
  return doc.atomic(label, async () => {
    let didPatch = false;
    const off = doc.undo.on('stack-item-added', (event) => {
      // Another tracked writer (typing) can open an entry inside the action.
      if (didPatch || !doc.undo.isAtomicActionEntry(event.stackItem)) return;
      didPatch = true;
      patchMeta(event.stackItem.meta);
      off();
    });
    try {
      return await fn();
    } finally {
      // Detach unconditionally — covers both branches:
      //   - listener fired → off() inside the callback already ran;
      //     this second call is a no-op.
      //   - body produced no tracked writes → listener never fired;
      //     this call prevents leaking the subscription past our atomic.
      off();
    }
  });
}
