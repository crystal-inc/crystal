/**
 * Options for textCase variable select. Engine vocabulary — matches the text
 * schema's `textCase` mark values (see `packages/engine/src/nodes/text/schema.ts`).
 * Renderer's `applyTextCase` (`packages/renderer/src/shapes/text/measure.ts`)
 * only matches these values; binding a variable holding a CSS-style value
 * like `'uppercase'` would resolve through writeBack without translation and
 * the painter would silently skip the transform.
 */
export const TEXT_CASE_OPTIONS = ['none', 'upper', 'lower', 'title', 'small-caps'] as const;

/**
 * Options for textDecoration variable select. Engine vocabulary — matches
 * the text schema's `textDecoration` mark values. `underline-strike` is an
 * engine-only state the painter draws as both decorations stacked; the
 * legacy CSS `'strikethrough'` value would silently render no decoration.
 */
export const TEXT_DECORATION_OPTIONS = ['none', 'underline', 'strike', 'underline-strike'] as const;
