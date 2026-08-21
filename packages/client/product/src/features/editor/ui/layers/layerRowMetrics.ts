import { MENU_INDENT_PX } from '@/shared/app-shell';

/**
 * What a layer row keeps before its leading edge — the arrow on a row that has
 * one, and the reserved column in its place on a row that does not.
 *
 * HALF a nesting step, and deliberately LESS than the `px-2` a menu item spends
 * inside its own box. The tree is not a flat list and the two differ in a way
 * that matters here:
 *
 *  - a menu item's inset is followed immediately by its first ink — a glyph or
 *    a word — so all 8px of it are visible air. A tree row's is followed by the
 *    14px disclosure column, in which a 9px chevron is CENTRED, so the row
 *    carries about two and a half more pixels of its own before anything is
 *    drawn. Matching the flat lists structurally therefore overshoots them
 *    optically;
 *  - a full step is what one LEVEL of nesting is worth. Spending it before the
 *    root makes every root row read as though it were already indented one
 *    level, which is the opposite of what the inset is for.
 *
 * So this is the tree's own number rather than the shell's, and the shell's own
 * `px-2` is left where it is: the dashboard and the Token lists are right at 8,
 * and nothing about them wants to move. What IS shared is the STEP below.
 */
const LAYER_ROW_LEADING_INSET = MENU_INDENT_PX / 2;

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
