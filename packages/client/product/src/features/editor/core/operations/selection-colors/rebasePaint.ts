import type { Paint } from '@repo/paint';

type Fields = Readonly<Record<string, unknown>>;

/** Structural equality of JSON-shaped values, regardless of key order. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Fields;
  const right = b as Fields;
  const keys = Object.keys(left).filter((key) => left[key] !== undefined);
  return (
    keys.length ===
      Object.keys(right).filter((key) => right[key] !== undefined).length &&
    keys.every((key) => sameValue(left[key], right[key]))
  );
}

const stopId = (stop: unknown) =>
  typeof stop === 'object' && stop !== null && 'id' in stop
    ? (stop as { id?: unknown }).id
    : undefined;

const identified = (stops: unknown): stops is readonly Fields[] =>
  Array.isArray(stops) &&
  stops.every((stop) => typeof stopId(stop) === 'string');

/** `current` with every field `edited` changed from `base`; a field is one value. */
function rebaseFields(base: Fields, edited: Fields, current: Fields): Fields {
  const result: Record<string, unknown> = { ...current };
  for (const key of new Set([...Object.keys(base), ...Object.keys(edited)])) {
    if (sameValue(base[key], edited[key])) continue;
    if (!(key in edited)) delete result[key];
    else if (
      key === 'stops' &&
      identified(base[key]) &&
      identified(edited[key]) &&
      identified(current[key])
    )
      result[key] = rebaseStops(base[key], edited[key], current[key]);
    else result[key] = edited[key];
  }
  return result;
}

/** Stops matched by id: changed ones are rebased, removed ones dropped, new ones added. */
function rebaseStops(
  base: readonly Fields[],
  edited: readonly Fields[],
  current: readonly Fields[],
): Fields[] {
  const before = new Map(base.map((stop) => [stopId(stop), stop]));
  const after = new Map(edited.map((stop) => [stopId(stop), stop]));
  const result: Fields[] = [];
  for (const stop of current) {
    const id = stopId(stop);
    const was = before.get(id);
    const now = after.get(id);
    if (!was) result.push(stop);
    else if (now) result.push(rebaseFields(was, now, stop));
  }
  const kept = new Set(current.map(stopId));
  for (const stop of edited)
    if (!before.has(stopId(stop)) && !kept.has(stopId(stop))) result.push(stop);
  return result;
}

/**
 * What an edit made from a stale view of a paint does to the paint as it now
 * stands: only what the edit changed from `base` (a colour, a stop, an angle)
 * lands on `current`, so newer changes elsewhere in the paint survive. A
 * change of kind replaces the paint, as it replaces every field.
 */
export function rebasePaint(base: Paint, edited: Paint, current: Paint): Paint {
  if (sameValue(base, edited)) return current;
  if (edited.type !== base.type || current.type !== base.type) return edited;
  return rebaseFields(
    base as unknown as Fields,
    edited as unknown as Fields,
    current as unknown as Fields,
  ) as unknown as Paint;
}
