/**
 * Token source-string regex patterns — single source of truth.
 * Used by the parser, serializer, usage walker, and UI display layer.
 */

/** Quick-test if a source string contains any opening brace */
export const HAS_BRACE_RE = /\{/;

/** Detects expression syntax — math operators or whitelisted function calls */
export const HAS_OPERATOR_RE =
  /[+\-*/%^]|\b(roundTo|lerp|min|max|darken|lighten|mix|alpha)\(/;

/**
 * Matches a single reference in either syntax — `{path}` or `$path`.
 * Capture group 1 = path inside braces; capture group 2 = path after dollar.
 * Global flag for `matchAll`/replace; the consumer helpers in `references.ts`
 * use this and provide a typed surface — prefer them over raw regex use.
 */
export const REFERENCE_RE =
  /\{([^{}]+)\}|\$([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)/g;
