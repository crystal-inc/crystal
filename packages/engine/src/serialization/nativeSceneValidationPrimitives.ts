export function assertPlainObject(
  value: unknown,
  label: string,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object`);
}

export function assertExactKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key))
      throw new Error(`${label} contains unknown field "${key}"`);
  }
}

export function assertNonEmptyString(
  value: unknown,
  label: string,
): asserts value is string {
  if (typeof value !== 'string' || value.length === 0)
    throw new Error(`${label} must be a non-empty string`);
}

export function assertRequiredKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  label: string,
): void {
  for (const key of keys) {
    if (!(key in value)) throw new Error(`${label}.${key} is required`);
  }
}

/**
 * The single numeric gate in front of every validator in this folder.
 *
 * Finiteness is enforced HERE, not inherited from a caller. Every range guard
 * downstream (`validateRgba`'s `[0, 1]`, the adjustment `[-1, 1]` clamps, the
 * radial ratio bounds) is written as a pair of comparisons, and every
 * comparison against `NaN` is false — so a `NaN` that reaches a range check
 * passes it. `validateAndCloneSnapshot` does canonicalize first and the
 * canonicalizer rejects non-finite numbers, but that made the safety of this
 * layer depend on the call order of the layer above it: any caller validating
 * components without a canonical pass in front inherited a hole that puts `NaN`
 * into a transform and poisons bounds, hit-testing and the spatial index.
 */
export function assertNumber(
  value: unknown,
  label: string,
): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(`${label} must be a finite number`);
}

export function assertBoolean(
  value: unknown,
  label: string,
): asserts value is boolean {
  if (typeof value !== 'boolean') throw new Error(`${label} must be a boolean`);
}

export function assertString(
  value: unknown,
  label: string,
): asserts value is string {
  if (typeof value !== 'string') throw new Error(`${label} must be a string`);
}

export function assertArray(
  value: unknown,
  label: string,
): asserts value is unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
}

export function assertEnum(
  value: unknown,
  allowed: readonly string[],
  label: string,
): asserts value is string {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new Error(`${label} is invalid`);
  }
}
export function validateRgba(value: unknown, label: string): void {
  assertPlainObject(value, label);
  assertExactKeys(value, new Set(['r', 'g', 'b', 'a']), label);
  assertRequiredKeys(value, ['r', 'g', 'b', 'a'], label);
  for (const key of ['r', 'g', 'b', 'a']) {
    assertNumber(value[key], `${label}.${key}`);
    if ((value[key] as number) < 0 || (value[key] as number) > 1)
      throw new Error(`${label}.${key} must be in the range [0, 1]`);
  }
}
