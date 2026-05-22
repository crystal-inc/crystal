import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import type { UndoStackItem } from '../undo/Undo';

/**
 * Run a labeled atomic and patch arbitrary meta onto the resulting
 * `Y.UndoManager` stack item. Generic version of "open atomic + override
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
 *   - apps/web's `atomicWithPreSelectionSnapshot` — selection-sidecar pre-
 *     state for editing-mode exits + empty-text cleanup atomics where the
 *     surrounding code mutates `selectedIds` AFTER the atomic body runs.
 *   - any future surface that needs "Cmd+Z restores my custom pre-write
 *     state, not the default post-write snapshot" semantics — wrap and go.
 *
 * Coordination contract:
 *   1. `patchMeta` fires synchronously while the stack item is on top of
 *      the undo stack. It can `meta.set(...)` any key, including opt-out
 *      flags that the global subscriber reads to skip its own writes.
 *   2. If the atomic body produces NO tracked Yjs writes, no stack item is
 *      created, and `patchMeta` is NEVER invoked. The one-shot listener
 *      self-unsubscribes via `didPatch`; the `finally { off() }` safety
 *      belt cleans up regardless.
 *   3. The patch is data-driven — does NOT rely on listener-registration
 *      order. If the global subscriber writes first, the caller patches
 *      over it (or sets a skip flag for the global subscriber to honor on
 *      its next read).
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
  let didPatch = false;
  const off = doc.undo.on('stack-item-added', (event) => {
    if (didPatch) return;
    didPatch = true;
    patchMeta(event.stackItem.meta);
    off();
  });
  try {
    return await doc.atomic(label, fn);
  } finally {
    // Safety: if the atomic produced no tracked writes, the listener
    // never fired — without this, it would leak and stamp the NEXT
    // atomic's stack item with stale meta.
    off();
  }
}
