import { keymap } from 'prosemirror-keymap';
import { baseKeymap } from 'prosemirror-commands';
import {
  splitListItem, liftListItem, sinkListItem, wrapInList,
} from 'prosemirror-schema-list';
import { toggleBold, toggleItalic, toggleUnderline, toggleStrike } from '@repo/engine/nodes/text/commands';
import { textSchema } from '@repo/engine/nodes/text/schema';
import type { Plugin } from 'prosemirror-state';

export function buildTextKeymap(): Plugin[] {
  return [
    keymap({
      'Mod-b': toggleBold,
      'Mod-i': toggleItalic,
      'Mod-u': toggleUnderline,
      'Mod-Shift-x': toggleStrike,
      Enter: splitListItem(textSchema.nodes.list_item),
      Tab: sinkListItem(textSchema.nodes.list_item),
      'Shift-Tab': liftListItem(textSchema.nodes.list_item),
      'Mod-Shift-7': wrapInList(textSchema.nodes.ordered_list),
      'Mod-Shift-8': wrapInList(textSchema.nodes.bullet_list),
    }),
    keymap(baseKeymap),
  ];
}
