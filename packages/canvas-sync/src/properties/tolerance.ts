/**
 * What canvas sync carries, what each carried property is MEASURED IN, and
 * therefore how close two readings of it have to be before they are the same
 * reading.
 *
 * This table exists because the two sides do not store geometry the same way. A
 * design tool normalizes placement through a transform matrix, so a written
 * `100` reads back as `99.99999`. Comparing exactly would classify every one of
 * our own writes as a fresh human edit, write it back, read a new rounding, and
 * loop forever — which is the failure canvas sync's echo filter exists to
 * prevent.
 *
 * The fix is NOT one epsilon. A tolerance is a statement about a unit: a
 * thousandth of a pixel is below anything a person can place, while a
 * thousandth of anything else may be enormous or meaningless. So the tolerance
 * belongs to the property's TYPE, and a property with no measurement — a name,
 * a kind word — carries `null` rather than a `0` that reads like a very small
 * epsilon.
 *
 * Two compile-time guards keep the table honest: {@link SYNC_PROPERTY_TYPES} is
 * exhaustive over {@link SyncProperty}, and {@link SYNC_PROPERTY_TOLERANCE} is
 * exhaustive over {@link SyncPropertyType}. Adding a property therefore forces
 * naming its type, and adding a type forces stating how close is close enough.
 */

/**
 * Every property canvas sync compares across the boundary.
 *
 * TODO: breadth is later tickets' work. When rotation arrives it declares an
 * `'angle-deg'` type (degrees wrap at 360 and a matrix decomposition is noisier
 * than a translation, so it is NOT the length tolerance), and opacity declares a
 * `'ratio'` type on 0..1. Neither may reuse `'length-px'`.
 */
export type SyncProperty = 'x' | 'y' | 'name' | 'kind';

/**
 * The measurement a property IS — the thing a tolerance can be stated about.
 *
 * `'text'` and `'kind-token'` are separate even though both compare exactly:
 * they are different vocabularies, and collapsing them would mean the next
 * text-like property silently inherits whatever the kind word decided.
 */
export type SyncPropertyType = 'length-px' | 'text' | 'kind-token';

export const SYNC_PROPERTY_TYPES = {
  x: 'length-px',
  y: 'length-px',
  name: 'text',
  kind: 'kind-token',
} as const satisfies Record<SyncProperty, SyncPropertyType>;

/**
 * How far apart two readings of one type may be and still be the same reading.
 *
 * `null` means the type is not measured at all, so no distance exists to be
 * tolerant about and the values are compared exactly.
 *
 * A thousandth of a pixel: transform-matrix normalization moves a placement by
 * around a hundred-thousandth, and no design tool lets a person place anything
 * that finely, so this is comfortably above the noise and comfortably below
 * intent.
 */
export const SYNC_PROPERTY_TOLERANCE = {
  'length-px': 0.001,
  text: null,
  'kind-token': null,
} as const satisfies Record<SyncPropertyType, number | null>;

/** A caller's per-TYPE widening. There is deliberately no per-property one. */
export type SyncToleranceOverrides = Partial<Record<SyncPropertyType, number>>;

/** The value shapes a carried property can hold. */
export type SyncPropertyValue = number | string;

/** How close two readings of `property` may be. `null` when it is not measured. */
export function toleranceFor(property: SyncProperty, overrides?: SyncToleranceOverrides): number | null {
  const type = SYNC_PROPERTY_TYPES[property];
  return overrides?.[type] ?? SYNC_PROPERTY_TOLERANCE[type];
}

/**
 * Are these two readings of the same property the same reading?
 *
 * Mismatched shapes are NOT equal and are never coerced — a `'100'` arriving
 * where a number belongs is a client bug, and quietly agreeing with it would
 * hide the bug behind a correct-looking sync. Non-finite lengths are never
 * equal to anything, including themselves, because there is no position they
 * name.
 */
export function sameValue(
  property: SyncProperty,
  left: SyncPropertyValue,
  right: SyncPropertyValue,
  overrides?: SyncToleranceOverrides,
): boolean {
  const tolerance = toleranceFor(property, overrides);
  if (tolerance === null) {
    return typeof left === typeof right && left === right;
  }
  if (typeof left !== 'number' || typeof right !== 'number') return false;
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
  return Math.abs(left - right) <= tolerance;
}
