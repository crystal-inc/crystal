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
