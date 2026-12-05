/**
 * Sentinel returned by `commonOrMixed` when selected nodes carry different
 * values for the same field. Components render this as the literal placeholder
 * text `"Mixed"`. Never assigned, never compared against `null` / `undefined`.
 */
export const MIXED: unique symbol = Symbol('MIXED');

export type WithMixed<T> = T | typeof MIXED;

/**
 * Reduce a per-item read to either the common value or `MIXED`. `undefined` when
 * `items` is empty (no selection). Equality defaults to `Object.is` — pass a
 * custom predicate when comparing structural values (paints, transforms, …).
 * A read may report MIXED itself, which ends the scan without comparing it.
 */
export function commonOrMixed<T, Item = string>(
  items: readonly Item[],
  read: (item: Item) => WithMixed<T>,
  eq: (a: NoInfer<T>, b: NoInfer<T>) => boolean = Object.is,
): WithMixed<T> | undefined {
  if (items.length === 0) return undefined;
  const first = read(items[0]!);
  if (first === MIXED) return MIXED;
  for (let i = 1; i < items.length; i++) {
    const value = read(items[i]!);
    if (value === MIXED || !eq(first, value)) return MIXED;
  }
  return first;
}

/**
 * Reduce a list of already-collected values to either the common value or
 * `MIXED`. Companion to `commonOrMixed` for callers whose source isn't a
 * per-id read — collect from a PM walk, a yjs observer, a flat array, etc.
 *
 * Accepts `WithMixed<T>[]` so it composes with itself. If any element is
 * already `MIXED` the result is `MIXED` — propagation is automatic, the
 * `eq` predicate only needs to handle the concrete `T` shape.
 *
 *   Within a text node: PM walk → `T[]` → `reduceToMixed`.
 *   Across selected text nodes: per-node `WithMixed<T>` → `reduceToMixed`.
 *
 * Empty input returns `fallback` (sensible default for the field, e.g. `16`
 * for fontSize) rather than `undefined` — callers that need the empty signal
 * gate on their input length upstream.
 */
export function reduceToMixed<T>(
  values: readonly WithMixed<T>[],
  fallback: NoInfer<T>,
  eq: (a: NoInfer<T>, b: NoInfer<T>) => boolean = Object.is,
): WithMixed<T> {
  // `NoInfer` on `fallback` + `eq` so TypeScript infers `T` strictly from
  // `values` (e.g. `WithMixed<AutoResize>[]` → `T = AutoResize`). Without
  // it, a string-literal fallback like `'auto-width'` narrows `T` to that
  // literal, mismatches the broader value-array, and every call site
  // needs an `as WithMixed<...>[]` cast on the values to compensate.
  if (values.length === 0) return fallback;
  const first = values[0];
  if (first === MIXED) return MIXED;
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (v === MIXED || !eq(first, v as T)) return MIXED;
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
