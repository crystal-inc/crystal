import type { CssParseResult } from './result';

/**
 * Keys that identify an item rather than describe it. Stop `id`s and item
 * `referenceId`s are never written in CSS; the caller carries them over from
 * the source node, so they do not decide whether a print is exact.
 */
const IDENTITY_KEYS = new Set(['id', 'referenceId']);

/**
 * Structural equality on model values, strict about everything a reader can
 * see: `blendMode: 'normal'` and an absent `blendMode` differ, as do an
 * absent and a zero `spread`. Only identity keys are ignored, and a key
 * holding `undefined` counts as absent.
 */
export function sameModelValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return (
      a.length === bb.length && a.every((v, i) => sameModelValue(v, bb[i]))
    );
  }
  const keys = (o: object) =>
    Object.entries(o)
      .filter(([k, v]) => v !== undefined && !IDENTITY_KEYS.has(k))
      .map(([k]) => k)
      .sort();
  const ka = keys(a);
  const kb = keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) =>
    sameModelValue(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
    ),
  );
}

/**
 * The first candidate text that reads back to exactly `value`, or `null`
 * when none does. Every printer goes through this, so a shorthand is only
 * ever printed when reading it reproduces the model (`lower(print(v)) ≡ v`);
 * otherwise the caller keeps its JSON form.
 */
export function firstExact<T>(
  value: T,
  candidates: readonly (string | null)[],
  parse: (text: string) => CssParseResult<T>,
): string | null {
  for (const candidate of candidates) {
    if (candidate === null) continue;
    const back = parse(candidate);
    if (back.ok && back.notes.length === 0 && sameModelValue(back.value, value))
      return candidate;
  }
  return null;
}
