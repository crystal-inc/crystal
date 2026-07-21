/**
 * Extract the partial path after the last open `{` or `$` in autocomplete
 * input text. Used by the inline `{ref}` / `$ref` picker to decide whether
 * a suggestion list should open and what query to filter by.
 *
 * Returns `null` when the user has already closed the reference or moved
 * past it (operator, brace close, whitespace etc.) — the autocomplete
 * is then idle.
 *
 * Identifier rules mirror `REFERENCE_RE` from the engine: a `$path` is a
 * dot-chain of segments matching `[A-Za-z_][\w-]*` — any other character
 * (operators `+ - * /`, parens, brackets, commas, whitespace) terminates
 * the ref. Without this scan, typing `$base + 2` keeps autocomplete open
 * with the literal partial `"base + 2"` and produces no matches.
 */
export type PartialRef = { prefix: '{' | '$'; partial: string };

const NON_IDENTIFIER_RE = /[^\w.\-]/;

export function extractPartialRef(text: string): PartialRef | null {
  const lastBrace = text.lastIndexOf('{');
  const lastDollar = text.lastIndexOf('$');
  // The later trigger wins; reaching the closer/operator after a trigger
  // means the user has moved on, so we ignore it.
  if (lastBrace > lastDollar) {
    const after = text.slice(lastBrace + 1);
    if (after.includes('}')) return null;
    return { prefix: '{', partial: after };
  }
  if (lastDollar > -1) {
    const after = text.slice(lastDollar + 1);
    // `$path` ends at the first non-identifier character (operator,
    // whitespace, comma, paren, …) — same rule as `REFERENCE_RE`.
    if (NON_IDENTIFIER_RE.test(after)) return null;
    return { prefix: '$', partial: after };
  }
  return null;
}
