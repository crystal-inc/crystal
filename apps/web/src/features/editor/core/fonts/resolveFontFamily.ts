import { FONT_LIST } from './fontList';

/** The family every importer falls back to when the requested font isn't in the catalog. */
export const DEFAULT_IMPORT_FONT_FAMILY = 'Inter';

/** lowercased family → canonical family, for every font this app can actually load + render. The
 *  font manifest is built from `FONT_LIST`, so a family outside it has no loadable face — those map
 *  to the default. */
const AVAILABLE_FAMILIES: ReadonlyMap<string, string> = new Map(
  FONT_LIST.map((f) => [f.family.toLowerCase(), f.family]),
);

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
export function resolveAvailableFontFamily(family: string | null | undefined): string {
  if (!family) return DEFAULT_IMPORT_FONT_FAMILY;
  for (const raw of family.split(',')) {
    const name = raw.trim().replace(/^["']|["']$/g, '').trim();
    if (!name) continue;
    const canonical = AVAILABLE_FAMILIES.get(name.toLowerCase());
    if (canonical) return canonical;
  }
  return DEFAULT_IMPORT_FONT_FAMILY;
}
