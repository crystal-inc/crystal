/**
 * fontDefaults: canonical default font marks for the text schema.
 *
 * Single source of truth for the `fontFamily` / `fontWeight` / `fontStyle`
 * mark defaults. `schema.ts` declares the corresponding marks via
 * `markAttrs(DEFAULT_FONT_FAMILY)` / `markAttrs(DEFAULT_FONT_WEIGHT)` /
 * `markAttrs(DEFAULT_FONT_STYLE)`, and the document font scanner resolves
 * marks-absent runs to these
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
 * the boolean view the scanner uses stays in lockstep with the string view
 * the schema declares.
 */
export const DEFAULT_ITALIC = DEFAULT_FONT_STYLE === ('italic' as string);

interface LeafFontTuple {
  family: string;
  weight: number;
  italic: boolean;
}

export function createDefaultLeafFontTuple(): LeafFontTuple {
  return {
    family: DEFAULT_FONT_FAMILY,
    weight: DEFAULT_FONT_WEIGHT,
    italic: DEFAULT_ITALIC,
  };
}

/** A PM mark as it appears in the scanner's parsed doc JSON. */
type FontMark = { type: string; attrs?: Record<string, unknown> };

/** Apply a font mark while its caller walks all the marks on a text run. */
export function applyLeafFontMark(
  font: LeafFontTuple,
  type: unknown,
  value: unknown,
): boolean {
  switch (type) {
    case 'fontFamily':
      if (typeof value === 'string' && value.length > 0) font.family = value;
      return true;
    case 'fontWeight':
      if (typeof value === 'number') font.weight = value;
      return true;
    case 'fontStyle':
      if (typeof value === 'string') font.italic = value === 'italic';
      return true;
    default:
      return false;
  }
}

/**
 * Resolve a text leaf's `(family, weight, italic)` from its PM marks, falling
 * back to the inherited values for any mark the leaf doesn't carry. The single
 * definition the document font scanner uses.
 */
export function resolveLeafFontTuple(
  marks: readonly FontMark[] | undefined,
  inheritedFamily: string,
  inheritedWeight: number,
  inheritedItalic: boolean,
): LeafFontTuple {
  const font = {
    family: inheritedFamily,
    weight: inheritedWeight,
    italic: inheritedItalic,
  };
  for (const mark of marks ?? [])
    applyLeafFontMark(font, mark.type, mark.attrs?.value);
  return font;
}
