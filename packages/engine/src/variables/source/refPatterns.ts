/**
 * Variable reference regex patterns — single source of truth.
 * Used by the parser, serializer, usage walker, and UI display layer.
 */

/** Source string is exactly one reference: `{path.to.variable}` */
export const PURE_REF_RE = /^\{([^{}]+)\}$/;

/** Quick-test if a source string contains any opening brace */
export const HAS_BRACE_RE = /\{/;

/** All references inside a source string (global, with capture group) */
export const REF_IN_SOURCE_RE = /\{([^{}]+)\}/g;
