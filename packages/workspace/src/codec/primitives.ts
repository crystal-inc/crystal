/**
 * Field-level checks shared by every persisted-record codec in this package.
 *
 * A codec parses UNTRUSTED input: IndexedDB outlives the code that wrote it,
 * and a record can arrive from another tab or an older build. Each domain keeps
 * its own error type so a failure names the record it came from, but the rules
 * themselves — what a timestamp is, what an exact key set is — are one
 * implementation.
 */
export type CodecErrorFactory = (message: string) => Error;

export function requireRecord(
  value: unknown,
  fail: CodecErrorFactory,
  name = 'record',
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fail(`${name} must be a plain object`);
  }
  return value as Record<string, unknown>;
}

/**
 * Exact key set — no missing and no extra fields.
 *
 * Rejecting unknown keys is what makes a schema version meaningful: a record
 * written by a newer build is refused instead of being silently half-read.
 */
export function requireExactKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
  fail: CodecErrorFactory,
): Record<string, unknown> {
  const actual = Object.keys(record);
  const missingOrExtra =
    actual.length !== keys.length ||
    keys.some((key) => !Object.prototype.hasOwnProperty.call(record, key));
  if (missingOrExtra) {
    throw fail(`unexpected fields: ${actual.join(', ')}`);
  }
  return record;
}

export function requireString(
  value: unknown,
  field: string,
  fail: CodecErrorFactory,
): string {
  if (typeof value !== 'string') throw fail(`${field} must be a string`);
  return value;
}

export function requireNonEmptyString(
  value: unknown,
  field: string,
  fail: CodecErrorFactory,
): string {
  const text = requireString(value, field, fail);
  if (text.length === 0) throw fail(`${field} must not be empty`);
  return text;
}

export function requireNullableString(
  value: unknown,
  field: string,
  fail: CodecErrorFactory,
): string | null {
  return value === null ? null : requireString(value, field, fail);
}

export function requireNullableNonEmptyString(
  value: unknown,
  field: string,
  fail: CodecErrorFactory,
): string | null {
  return value === null ? null : requireNonEmptyString(value, field, fail);
}

export function requireTimestamp(
  value: unknown,
  field: string,
  fail: CodecErrorFactory,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw fail(`${field} must be a finite non-negative number`);
  }
  return value;
}

export function requireNullableTimestamp(
  value: unknown,
  field: string,
  fail: CodecErrorFactory,
): number | null {
  return value === null ? null : requireTimestamp(value, field, fail);
}

export function requirePositiveInteger(
  value: unknown,
  field: string,
  fail: CodecErrorFactory,
): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw fail(`${field} must be a positive integer`);
  }
  return value;
}
