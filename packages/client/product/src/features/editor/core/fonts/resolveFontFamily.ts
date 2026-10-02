import { createCatalogFontResolver } from '@repo/workspace/web-import';
import { FONT_LIST } from './fontList';

/** The family every importer falls back to when the requested font isn't in the catalog. */
export const DEFAULT_IMPORT_FONT_FAMILY = 'Inter';

/**
 * Resolve an imported `font-family` to a family this app can render.
 *
 * The value may be a single name or a CSS STACK (`Roboto, Arial, sans-serif`, or a system stack like
 * `-apple-system, BlinkMacSystemFont, …`). We walk the stack and return the FIRST family that's in
 * the catalog (canonical casing); a system font, a generic keyword (`serif`/`sans-serif`/…), an
 * unknown/custom family, `null`/`undefined`, or an empty value all fall back to `Inter` — SILENTLY.
 *
 * Used by every importer (web-import, the `.fig` importer): a page or file that references a font we
 * don't ship renders in Inter instead of a broken/unloadable reference, with no warning (font
 * substitution on import is expected, not a fidelity loss worth surfacing).
 */
export const resolveAvailableFontFamily = createCatalogFontResolver(
  FONT_LIST.map((font) => font.family),
  DEFAULT_IMPORT_FONT_FAMILY,
);
