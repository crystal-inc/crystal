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

/**
 * The vertical slot one row occupies: the row's own `h-7` plus the 2px that
 * used to be the list's `gap-0.5`.
 *
 * The gap became padding on the slot because the tree is virtualized, and a
 * virtualizer places rows by arithmetic rather than by flow — a gap BETWEEN
 * children is one fewer than the children, so a window starting at row 500
 * would sit two pixels off for every row above it. Padding belongs to the row,
 * so N rows are exactly N slots wherever the window starts.
 *
 * It is a pixel count because the virtualizer needs one before anything is
 * measured, which couples it to Tailwind's 16px root: `h-7` is 1.75rem and the
 * old gap was 0.125rem. A root font size other than 16px would need this to be
 * derived instead.
 */
export const LAYER_ROW_SLOT_PX = 30;
