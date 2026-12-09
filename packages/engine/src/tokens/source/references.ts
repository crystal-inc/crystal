/**
 * Reference handling — the single surface for detecting, extracting, and
 * rewriting token references in a source string. Both `{path}` and
 * `$path` syntaxes are accepted everywhere, in line with the DTCG ecosystem.
 *
 * Consumers SHOULD NOT use the raw `REFERENCE_RE` regex directly — go
 * through these helpers. They handle whitespace, mixed syntaxes, and the
 * pure-vs-embedded distinction in one place.
 */

import { REFERENCE_RE } from './refPatterns';

// Non-global twin of REFERENCE_RE for yes/no checks. Avoids the `lastIndex`
// state machine that comes with the `g` flag (would corrupt repeated
// `.test()` calls) and lets V8 short-circuit at the first match instead of
// scanning the whole string.
const REFERENCE_TEST_RE = new RegExp(REFERENCE_RE.source);

/**
 * All reference paths in a source string, in textual order. Both `{path}`
 * and `$path` are extracted as bare paths (without braces or `$`).
 *
 * Examples:
 *   findReferences('{a} + $b')           → ['a', 'b']
 *   findReferences('rgba({color}, 0.5)') → ['color']
 *   findReferences('mix({a}, {b}, 0.5)') → ['a', 'b']
 *   findReferences('plain text')         → []
 */
export function findReferences(source: string): string[] {
  const out: string[] = [];
  for (const match of source.matchAll(REFERENCE_RE)) {
    const path = (match[1] ?? match[2])?.trim();
    if (path) out.push(path);
  }
  return out;
}

/**
 * Quick check — does the source contain any reference start? Cheaper than
 * `findReferences` for hot paths where you only need yes/no.
 *
 * Two-stage: a `String.includes` pre-check on the reference-start chars
 * (V8's ATOM path for single-char patterns is ~40% faster than even a
 * minimal Irregexp scan — see v8-reviews issue 6633), then the full
 * non-global regex test only when at least one start char is present.
 */
export function containsReference(source: string): boolean {
  if (!source.includes('{') && !source.includes('$')) return false;
  return REFERENCE_TEST_RE.test(source);
}

/**
 * Returns the path if the trimmed source is exactly ONE reference and
 * nothing else; null otherwise. Used by parser/serializer to detect
 * "this whole thing is a pointer to another token".
 *
 * Examples:
 *   asPureReference('{a.b}')   → 'a.b'
 *   asPureReference('  $x  ')  → 'x'
 *   asPureReference('{a} + 1') → null     // not pure
 *   asPureReference('hello')   → null
 */
export function asPureReference(source: string): string | null {
  const trimmed = source.trim();
  if (!trimmed) return null;
  const refs = findReferences(trimmed);
  if (refs.length !== 1) return null;
  const path = refs[0]!;
  // The trimmed source must match the canonical wrapper for that path.
  if (trimmed === `{${path}}` || trimmed === `$${path}`) return path;
  // A brace may pad its path: `{ dim.base }` names the same token as
  // `{dim.base}`. Whitespace typed inside a brace is a typing habit, not a
  // different reference, and reading it as an unresolvable one strands an
  // edit the user cannot see anything wrong with.
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    if (trimmed.slice(1, -1).trim() === path) return path;
  }
  return null;
}

/**
 * Replace every occurrence of `oldPath` in source string references with
 * `newPath`. Preserves the original syntax form per occurrence (a `{old}`
 * stays braced, a `$old` stays dollar-prefixed).
 *
 * Examples:
 *   replaceReference('{a.b} + $a.b', 'a.b', 'x.y') → '{x.y} + $x.y'
 *   replaceReference('rgba({color})', 'color', 'tone') → 'rgba({tone})'
 */
export function replaceReference(
  source: string,
  oldPath: string,
  newPath: string,
): string {
  return source.replace(REFERENCE_RE, (raw, bracedPath, dollarPath) => {
    const path = (bracedPath ?? dollarPath)?.trim();
    if (path !== oldPath) return raw;
    return bracedPath !== undefined ? `{${newPath}}` : `$${newPath}`;
  });
}

/** Apply a simultaneous path mapping in one reference scan (swap-safe). */
export function replaceReferences(
  source: string,
  paths: ReadonlyMap<string, string>,
): string {
  return source.replace(REFERENCE_RE, (raw, bracedPath, dollarPath) => {
    const path = (bracedPath ?? dollarPath)?.trim();
    if (!path) return raw;
    const replacement = paths.get(path);
    if (replacement === undefined) return raw;
    return bracedPath !== undefined ? `{${replacement}}` : `$${replacement}`;
  });
}

/**
 * Replace every reference (in either `{path}` or `$path` form) with the
 * string returned by `resolve(path)`. The path passed to `resolve` is the
 * bare, trimmed path — without braces or `$`. Non-reference text passes
 * through untouched.
 *
 * Examples:
 *   substituteReferences('{a} + $b', p => p.toUpperCase()) → 'A + B'
 *   substituteReferences('rgba({c}, 0.5)', () => '#fff')   → 'rgba(#fff, 0.5)'
 */
export function substituteReferences(
  source: string,
  resolve: (path: string) => string,
): string {
  return source.replace(REFERENCE_RE, (raw, bracedPath, dollarPath) => {
    const path = (bracedPath ?? dollarPath)?.trim();
    if (!path) return raw;
    return resolve(path);
  });
}
