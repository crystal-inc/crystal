import { MENU_INDENT_PX } from '@/shared/app-shell';

/**
 * What a layer row keeps before its leading edge.
 *
 * One shell step, exactly the `px-2` a flat menu item spends inside its own
 * box. The surrounding cards and list wrappers already match:
 *
 *     Tasks: card px-1 + list px-1 + item px-2 = 16px
 *     Layers: card px-1 + tree px-1 + row  px-2 = 16px
 *
 * A disclosure slot is conditional and does not participate in this base
 * alignment: a leaf begins with its type icon, while a parent spends additional
 * space on the arrow it actually draws.
 */
const LAYER_ROW_LEADING_INSET = MENU_INDENT_PX;

/**
 * Where a layer row's content begins, in pixels, measured from the row's own
 * left edge.
 *
 * The leading inset above, then one step per level of nesting — and it is the
 * SHELL's step: `MenuIndent`'s `ml-2`, the same amount the dashboard moves a
 * nested group by and the same the Token tree moves a folder by. Taking the
 * number rather than the component is deliberate — see `MENU_INDENT_PX`: the
 * tree is one flat list of rows carrying their depth as a number, because its
 * drag controller hit-tests one element per layer, so there is no group here
 * to wrap.
 *
 * It is PADDING on the row, never a margin: the row's box stays full-width at
 * every depth, so the drop zone the drag controller measures — and the hover
 * surface the pointer meets — is the whole row wherever the row sits.
 */
export function layerRowIndent(depth: number): number {
  return LAYER_ROW_LEADING_INSET + MENU_INDENT_PX * Math.max(0, depth);
}
