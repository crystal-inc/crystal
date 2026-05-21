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
 */
export function buildTextKeymap(fragment: Y.XmlFragment): Plugin[] {
  const fragmentResolver = (): Y.XmlFragment => fragment;
  return [
    keymap({
      'Mod-b': toggleBold,
      'Mod-i': toggleItalic,
      'Mod-u': toggleUnderline,
      'Mod-Shift-x': toggleStrike,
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
