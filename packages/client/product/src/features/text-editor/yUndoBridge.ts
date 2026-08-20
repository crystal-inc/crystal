/**
 * Tiny ProseMirror plugin that stamps PM relative-position selection meta
 * onto stack items of an externally-owned `Y.UndoManager`. Conceptually
 * a forked-down version of `y-prosemirror/src/plugins/undo-plugin.js` with
 * two material changes:
 *
 *   1. Accepts the `Y.UndoManager` as a constructor argument and does NOT
 *      create or own one. Critical: the upstream `yUndoPlugin` calls
 *      `undoManager.destroy()` in its plugin view destroy hook (verified in
 *      `node_modules/y-prosemirror/src/plugins/undo-plugin.js`). For our
 *      shared `doc.undo.manager`, that would also clear `trackedOrigins`,
 *      detach the `afterTransaction` listener, and wipe every observer —
 *      catastrophic for the rest of the app. We unsubscribe ONLY our own
 *      listeners on destroy.
 *
 *   2. No `undoCommand` / `redoCommand` exports. The text-editor keymap
 *      already routes `Mod-z` / `Mod-Shift-z` through `doc.undo.undo()` /
 *      `doc.undo.redo()` via callback — same code path the canvas uses.
 *
 * What it actually does:
 *   - On every PM transaction, captures the BEFORE-transaction selection
 *     as a Yjs `RelativePosition` (resolves to the correct absolute pos
 *     even after concurrent edits land via collab sync).
 *   - On `stack-item-added`, stamps that captured relative position onto
 *     the new stack item under the ySyncPlugin binding key.
 *   - On `stack-item-popped`, reads the stamped position off the popped
 *     item and writes it back to `binding.beforeTransactionSelection` —
 *     the ySyncPlugin's reverse-sync consumes that field to restore the PM
 *     caret to where it was before the typing happened.
 *
 * Net effect: cmd+z after a typing burst rewinds the text AND lands the
 * caret at the start of the burst (where it was before typing), rather
 * than letting PM guess.
 */

import * as Y from 'yjs';
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { ySyncPluginKey, getRelativeSelection } from 'y-prosemirror';

interface RelativeSelection {
  anchor: Y.RelativePosition;
  head: Y.RelativePosition;
}

/**
 * Subset of `y-prosemirror`'s `ProsemirrorBinding` we touch. The upstream
 * binding type is internal (not exported), so we narrow against a structural
 * type that captures only the field we depend on — keeping the dependency
 * surface small and surfacing any upstream shape change at THIS interface.
 *
 * `beforeTransactionSelection` is the field ySyncPlugin's reverse-sync
 * consumes after an undo to position the PM caret. Writing here is how we
 * forward the meta we stamped during the original write.
 */
interface MinimalBinding {
  beforeTransactionSelection: RelativeSelection | null | undefined;
}

interface StackItemEvent {
  stackItem: { meta: Map<unknown, unknown> };
}

const yUndoBridgeKey = new PluginKey<RelativeSelection | null>('crystal/yUndoBridge');

/** Pull the live ySyncPlugin binding for a given PM state. */
function readBinding(state: EditorState): MinimalBinding | null {
  const ystate = ySyncPluginKey.getState(state) as { binding?: MinimalBinding } | undefined;
  return ystate?.binding ?? null;
}

export function yUndoBridge(undoManager: Y.UndoManager): Plugin<RelativeSelection | null> {
  return new Plugin<RelativeSelection | null>({
    key: yUndoBridgeKey,
    state: {
      init: () => null,
      apply: (_tr, _prev, oldState: EditorState) => {
        // `binding` is only present once the editor is fully wired up;
        // first-init transactions can fire before it lands.
        const binding = readBinding(oldState);
        if (!binding) return null;
        // `getRelativeSelection` reads PM selection from `oldState` and
        // returns Yjs relative positions. Capturing BEFORE the transaction
        // means each new stack item lands carrying "where the caret was
        // when this change started" — exactly what we want to restore on
        // undo.
        // Upstream signature accepts the full ProsemirrorBinding; we only
        // expose the field we touch on undo, so cast to the parameter type.
        return getRelativeSelection(
          binding as unknown as Parameters<typeof getRelativeSelection>[0],
          oldState,
        );
      },
    },
    view: (view) => {
      const onAdded = ({ stackItem }: StackItemEvent): void => {
        const binding = readBinding(view.state);
        if (!binding) return;
        const prevSel = yUndoBridgeKey.getState(view.state);
        if (prevSel) stackItem.meta.set(binding, prevSel);
      };

      const onPopped = ({ stackItem }: StackItemEvent): void => {
        const binding = readBinding(view.state);
        if (!binding) return;
        const stamped = stackItem.meta.get(binding) as RelativeSelection | undefined;
        if (stamped) binding.beforeTransactionSelection = stamped;
      };

      undoManager.on('stack-item-added', onAdded);
      undoManager.on('stack-item-popped', onPopped);

      return {
        destroy: () => {
          // CRITICAL: only unsubscribe OUR listeners. Do NOT call
          // `undoManager.destroy()` — it would clear trackedOrigins and
          // detach the underlying `afterTransaction` observer, killing the
          // whole app-level undo system.
          undoManager.off('stack-item-added', onAdded);
          undoManager.off('stack-item-popped', onPopped);
        },
      };
    },
  });
}
