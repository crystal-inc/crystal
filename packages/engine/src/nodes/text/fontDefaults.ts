/**
 * fontDefaults — canonical default font marks for the text schema.
 *
 * Single source of truth for the `fontFamily` / `fontWeight` / `fontStyle`
 * mark defaults. `schema.ts` declares the corresponding marks via
 * `markAttrs(DEFAULT_FONT_FAMILY)` / `markAttrs(DEFAULT_FONT_WEIGHT)` /
 * `markAttrs(DEFAULT_FONT_STYLE)`, and the document scanners
 * (`scanDocFonts`, `scanDocCodepoints`) resolve marks-absent runs to these
 * same values. Keeping them here means the schema and the scanners reference
 * ONE constant instead of holding their own copies in lockstep via a comment.
 */

/** Default font family applied to runs with no `fontFamily` mark. */
export const DEFAULT_FONT_FAMILY = 'Inter';

/** Default font weight applied to runs with no `fontWeight` mark. */
export const DEFAULT_FONT_WEIGHT = 400;

/** Default font style applied to runs with no `fontStyle` mark. */
export const DEFAULT_FONT_STYLE = 'normal' as const;

/**
 * Whether the default style is italic. Derived from `DEFAULT_FONT_STYLE` so
 * the boolean view the scanners use stays in lockstep with the string view
 * the schema declares.
 */
export const DEFAULT_ITALIC = DEFAULT_FONT_STYLE === ('italic' as string);

/** A PM mark as it appears in the scanners' parsed doc JSON. */
type FontMark = { type: string; attrs?: Record<string, unknown> };

/**
 * Resolve a text leaf's `(family, weight, italic)` from its PM marks, falling
 * back to the inherited values for any mark the leaf doesn't carry. The single
 * definition both doc scanners (`scanDocFonts`, `scanDocCodepoints`) use — the
 * per-leaf resolution was previously copy-pasted byte-for-byte in each.
 */
export function resolveLeafFontTuple(
  marks: readonly FontMark[] | undefined,
  inheritedFamily: string,
  inheritedWeight: number,
  inheritedItalic: boolean,
): { family: string; weight: number; italic: boolean } {
  let family = inheritedFamily;
  let weight = inheritedWeight;
  let italic = inheritedItalic;
  for (const mark of marks ?? []) {
    const value = mark.attrs?.value;
    if (mark.type === 'fontFamily' && typeof value === 'string' && value.length > 0) {
      family = value;
    } else if (mark.type === 'fontWeight' && typeof value === 'number') {
      weight = value;
    } else if (mark.type === 'fontStyle' && typeof value === 'string') {
      italic = value === 'italic';
    }
  }
  return { family, weight, italic };
}
