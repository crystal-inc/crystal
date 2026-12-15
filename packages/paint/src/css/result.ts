/**
 * What a CSS value codec reports. Kept deliberately small and local: a caller
 * that knows more context (the op, the node id, the attribute) wraps each entry
 * with it rather than this module guessing at it.
 */

/** A value that could not be read: what the grammar wanted, what it found, and where. */
export interface CssDiagnostic {
  /** The grammar the reader wanted at this point, e.g. `<color>`. */
  readonly expected: string;
  /** The text it found instead, trimmed and cut to a readable length. */
  readonly got: string;
  /** Where in the value, outermost first, e.g. `layer 2, stop 3`. Absent for the whole value. */
  readonly at?: string;
  /** A one-line way out when there is an obvious one. */
  readonly hint?: string;
}

/** A value that was read, but not exactly as written (e.g. a colour clipped into sRGB). */
export interface CssNote {
  readonly at?: string;
  readonly message: string;
}

export type CssParseResult<T> =
  | { readonly ok: true; readonly value: T; readonly notes: readonly CssNote[] }
  | { readonly ok: false; readonly errors: readonly CssDiagnostic[] };

const GOT_LIMIT = 80;

export function quoteGot(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > GOT_LIMIT
    ? `${trimmed.slice(0, GOT_LIMIT - 1)}…`
    : trimmed;
}

export function cssError(
  expected: string,
  got: string,
  at?: string,
  hint?: string,
): CssDiagnostic {
  return {
    expected,
    got: quoteGot(got),
    ...(at ? { at } : {}),
    ...(hint ? { hint } : {}),
  };
}

export function ok<T>(
  value: T,
  notes: readonly CssNote[] = [],
): CssParseResult<T> {
  return { ok: true, value, notes };
}

export function fail<T>(...errors: CssDiagnostic[]): CssParseResult<T> {
  return { ok: false, errors };
}

/** `layer 2` + `stop 3` → `layer 2, stop 3`. */
export function joinAt(outer: string | undefined, inner: string | undefined) {
  if (!outer) return inner;
  if (!inner) return outer;
  return `${outer}, ${inner}`;
}

/** Re-locate every diagnostic and note of a nested result under `outer`. */
export function within<T>(
  outer: string,
  result: CssParseResult<T>,
): CssParseResult<T> {
  if (result.ok) {
    return ok(
      result.value,
      result.notes.map((n) => ({ ...n, at: joinAt(outer, n.at) })),
    );
  }
  return {
    ok: false,
    errors: result.errors.map((e) => ({ ...e, at: joinAt(outer, e.at) })),
  };
}

/**
 * Read every item, collecting ALL diagnostics rather than stopping at the
 * first, so one round of corrections fixes the whole value.
 */
export function collect<T>(
  results: readonly CssParseResult<T>[],
): CssParseResult<T[]> {
  const errors: CssDiagnostic[] = [];
  const notes: CssNote[] = [];
  const values: T[] = [];
  for (const result of results) {
    if (result.ok) {
      values.push(result.value);
      notes.push(...result.notes);
    } else errors.push(...result.errors);
  }
  return errors.length ? { ok: false, errors } : ok(values, notes);
}
