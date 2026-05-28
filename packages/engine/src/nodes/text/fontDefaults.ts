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
