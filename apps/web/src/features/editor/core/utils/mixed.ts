/**
 * Sentinel returned by `commonOrMixed` when selected nodes carry different
 * values for the same field. Components render this as the literal placeholder
 * text `"Mixed"`. Never assigned, never compared against `null` / `undefined`.
 */
export const MIXED: unique symbol = Symbol('MIXED');

export type WithMixed<T> = T | typeof MIXED;

/**
 * Reduce a per-id read to either the common value or `MIXED`. `undefined` when
 * `ids` is empty (no selection). Equality defaults to `Object.is` — pass a
 * custom predicate when comparing structural values (paints, transforms, …).
 */
export function commonOrMixed<T>(
  ids: readonly string[],
  read: (id: string) => T,
  eq: (a: T, b: T) => boolean = Object.is,
): WithMixed<T> | undefined {
  if (ids.length === 0) return undefined;
  const first = read(ids[0]);
  for (let i = 1; i < ids.length; i++) {
    if (!eq(first, read(ids[i]))) return MIXED;
  }
  return first;
}

/** Narrow `WithMixed<T> | undefined` to the MIXED sentinel. */
export function isMixed<T>(v: WithMixed<T> | undefined): v is typeof MIXED {
  return v === MIXED;
}

/**
 * Reduce a multi-selection read to a concrete `T` for code paths that cannot
 * represent the MIXED state (single-selection inputs that haven't yet been
 * taught about it). Returns `fallback` when the value is `MIXED` or
 * `undefined`. The value parameter accepts the wider `T | symbol | undefined`
 * shape that `commonOrMixed` returns; the symbol slot is what carries MIXED.
 */
export function valueOrFallback<T>(v: T | symbol | undefined, fallback: T): T {
  if (v === undefined || v === MIXED) return fallback;
  return v as T;
}
