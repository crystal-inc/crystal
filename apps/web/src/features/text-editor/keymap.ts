import { keymap } from 'prosemirror-keymap';
import { baseKeymap } from 'prosemirror-commands';
import {
  splitListItem, liftListItem, sinkListItem, wrapInList,
} from 'prosemirror-schema-list';
import {
  toggleBold, toggleItalic, toggleUnderline, toggleStrike, setTextAlign,
} from '@repo/engine/nodes/text/commands';
import { textSchema } from '@repo/engine/nodes/text/schema';
import type { Plugin } from 'prosemirror-state';
import type * as Y from 'yjs';

/**
 * Build the text-editor keymap plugin set.
 *
 * `fragment` is the Y.XmlFragment for the active text node — the paragraph
 * alignment shortcuts (`Mod-l/e/r/Shift-j`) close over it to write through
 * `setTextAlign` so the keymap and the property-panel alignment button share
 * one primitive (see `setTextAlign` doc comment in
 * `packages/engine/src/nodes/text/commands.ts`).
 *
 * `onUndo` / `onRedo` route Cmd+Z / Cmd+Shift+Z to workspace undo. The PM
 * editor is a contentEditable, which means the global `useUndoKeyboard`
 * listener (rooted on `window` via `useKeyDown`) skips it through the
 * canonical `isTypingInInput` helper. Binding undo here keeps both code
 * paths converging on the same `doc.undo.undo()` regardless of focus
 * state.
 */
export function buildTextKeymap(
  fragment: Y.XmlFragment,
  onUndo: () => void,
  onRedo: () => void,
): Plugin[] {
  const fragmentResolver = (): Y.XmlFragment => fragment;
  const undoCommand = () => { onUndo(); return true; };
  const redoCommand = () => { onRedo(); return true; };
  return [
    keymap({
      'Mod-z': undoCommand,
      'Mod-Shift-z': redoCommand,
      'Mod-y': redoCommand,
      'Mod-b': toggleBold(fragmentResolver),
      'Mod-i': toggleItalic(fragmentResolver),
      'Mod-u': toggleUnderline(fragmentResolver),
      'Mod-Shift-x': toggleStrike(fragmentResolver),
      'Mod-l': setTextAlign(fragmentResolver, 'left'),
      'Mod-e': setTextAlign(fragmentResolver, 'center'),
      'Mod-r': setTextAlign(fragmentResolver, 'right'),
      'Mod-Shift-j': setTextAlign(fragmentResolver, 'justify'),
      Enter: splitListItem(textSchema.nodes.list_item),
      Tab: sinkListItem(textSchema.nodes.list_item),
      'Shift-Tab': liftListItem(textSchema.nodes.list_item),
      'Mod-Shift-7': wrapInList(textSchema.nodes.ordered_list),
      'Mod-Shift-8': wrapInList(textSchema.nodes.bullet_list),
    }),
    keymap(baseKeymap),
  ];
}
