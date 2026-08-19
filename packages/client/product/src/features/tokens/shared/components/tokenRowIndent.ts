import { MENU_ITEM_GLYPH_PX, type MenuItemEmphasis } from '@/shared/app-shell';

/**
 * Where a Token row's TEXT begins, in pixels: the menu item's own `px-2`, then
 * the leading type glyph and the row's `gap-2.5` past it.
 *
 * A type row leads with an icon and the rows beneath it do not, so matching the
 * BUTTON edges would leave their words starting in two different columns. The
 * buttons do all start together — each is full-width and this is padding inside
 * it, so the hover surface is the whole row at every depth — and it is the text
 * that is lined up.
 *
 * The glyph is the EMPHASIS's, not a constant: the same list is drawn at both
 * sizes — `chrome` in the Tokens panel, `content` beside the canvas where it
 * stands among layer rows — and a fixed 14 would push every name below the type
 * row two pixels right of it on the smaller one.
 */
export function textOrigin(emphasis: MenuItemEmphasis = 'chrome'): number {
  return 8 + MENU_ITEM_GLYPH_PX[emphasis] + 10;
}

/** One level of nesting, matching the shell sidebar's own `ml-2`. */
export const INDENT_STEP = 8;

/** A folder's name sits where its type's does, then one step per level below. */
export function folderIndent(
  level: number,
  emphasis: MenuItemEmphasis = 'chrome',
): number {
  return textOrigin(emphasis) + INDENT_STEP * level;
}

/**
 * Tokens take no step of their own — they line up with whatever NAMES them: the
 * folder holding them, or the type row itself when nothing does. That grouping
 * is already said above them, and saying it twice only walks the list toward
 * the right edge.
 */
export function tokenBandIndent(
  level: number,
  emphasis: MenuItemEmphasis = 'chrome',
): number {
  return textOrigin(emphasis) + INDENT_STEP * Math.max(0, level - 1);
}

/**
 * A Token Set's row. Sets carry no leading glyph — the type rows do — so they
 * start from the menu item's own `px-2` rather than past an icon, one step in
 * from the section that heads them and one more per level of the slash tree.
 */
export function setRowIndent(level: number): number {
  return 8 + INDENT_STEP * (level + 1);
}
