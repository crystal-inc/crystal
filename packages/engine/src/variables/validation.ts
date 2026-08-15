import type { VariableType } from './types';

export type ValidationResult =
  | { ok: true }
  | { ok: false; reason: string; code?: 'MalformedUtf16' };

export interface VariableDataValidationFailure {
  readonly reason:
    | 'EmptyIdentity'
    | 'MalformedUtf16'
    | 'IdentityMismatch'
    | 'InvalidRelation'
    | 'DuplicateReference';
  readonly field: string;
  readonly value: string;
  readonly expected?: string;
}

export class VariableDataValidationError extends Error {
  readonly code = 'VariableDataValidationFailed' as const;
  readonly failure: VariableDataValidationFailure;

  constructor(failure: VariableDataValidationFailure) {
    const frozenFailure = Object.freeze({ ...failure });
    super(`Variable data validation failed: ${failure.field} (${failure.reason})`, {
      cause: frozenFailure,
    });
    this.name = 'VariableDataValidationError';
    this.failure = frozenFailure;
  }
}

const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;
const LOW_SURROGATE_START = 0xdc00;
const LOW_SURROGATE_END = 0xdfff;
const PRIMITIVE_TOKEN_VALUE_KEYS = new Set(['type', 'source']);
const COLOR_TOKEN_VALUE_KEYS = new Set(['type', 'source', 'modifier']);
const COMPOSITE_SOURCE_VALUE_KEYS = new Set(['type', 'source']);
const COMPOSITE_PARTS_VALUE_KEYS = new Set(['type', 'parts']);

/** Portable scan shared by identity, authoring, and import boundaries. */
export function isWellFormedUtf16(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= HIGH_SURROGATE_START && codeUnit <= HIGH_SURROGATE_END) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= LOW_SURROGATE_START && next <= LOW_SURROGATE_END)) return false;
      index += 1;
    } else if (codeUnit >= LOW_SURROGATE_START && codeUnit <= LOW_SURROGATE_END) {
      return false;
    }
  }
  return true;
}

export function assertWellFormedUtf16(value: string, fieldName: string): void {
  if (!isWellFormedUtf16(value)) {
    throw new VariableDataValidationError({
      reason: 'MalformedUtf16',
      field: fieldName,
      value,
    });
  }
}

/** Validate IDs and relationship endpoints before they enter a plan or Yjs. */
export function assertValidIdentityString(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new VariableDataValidationError({
      reason: 'EmptyIdentity',
      field,
      value: typeof value === 'string' ? value : String(value),
    });
  }
  if (!isWellFormedUtf16(value)) {
    throw new VariableDataValidationError({
      reason: 'MalformedUtf16',
      field,
      value,
    });
  }
}

export function assertValidDataString(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string') {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field,
      value: String(value),
    });
  }
  if (!isWellFormedUtf16(value)) {
    throw new VariableDataValidationError({
      reason: 'MalformedUtf16',
      field,
      value,
    });
  }
}

export function assertValidEntityName(value: unknown, field: string): asserts value is string {
  assertValidDataString(value, field);
  const validation = validateName(value);
  if (!validation.ok) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field,
      value,
    });
  }
}

export function assertValidSetName(value: unknown, field: string): asserts value is string {
  assertValidDataString(value, field);
  const validation = validateSetName(value);
  if (!validation.ok) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field,
      value,
    });
  }
}

/** Reject a caller-provided identity tuple that disagrees with its owning lane/key. */
export function assertMatchingIdentityString(
  value: unknown,
  expected: string,
  field: string,
): asserts value is string {
  assertValidIdentityString(value, field);
  assertValidIdentityString(expected, `${field}.expected`);
  if (value !== expected) {
    throw new VariableDataValidationError({
      reason: 'IdentityMismatch',
      field,
      value,
      expected,
    });
  }
}

export function assertOptionalMatchingIdentityString(
  value: unknown,
  expected: string,
  field: string,
): void {
  if (value !== undefined) assertMatchingIdentityString(value, expected, field);
}

export function assertExactPersistedRecordKeys(
  record: { keys(): IterableIterator<string> },
  allowed: ReadonlySet<string>,
  required: ReadonlySet<string>,
  field: string,
): void {
  const present = new Set<string>();
  for (const key of record.keys()) {
    present.add(key);
    if (!allowed.has(key)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field,
        value: `unsupported field "${key}"`,
      });
    }
  }
  for (const key of required) {
    if (!present.has(key)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field,
        value: `missing field "${key}"`,
      });
    }
  }
}

/**
 * Validate an AnyVariableValue about to be assigned to a variable of the given type.
 * Checks structural invariants:
 * - Modifier only allowed on color tokens.
 * - Composite tokens must have either `source` or `parts`, not both.
 * - Source strings must be non-empty.
 */
export function validateVariableValue(
  type: VariableType,
  value: unknown,
): ValidationResult {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: 'Token value must be an object' };
  }
  const valueType = Reflect.get(value, 'type');
  if (valueType !== type) {
    return {
      ok: false,
      reason: `Token type '${String(valueType)}' does not match variable type '${type}'`,
    };
  }

  if (type === 'typography' || type === 'boxShadow' || type === 'border') {
    const withSource = typeof Reflect.get(value, 'source') === 'string';
    const withParts = Reflect.get(value, 'parts') !== undefined;
    if (withSource && withParts) {
      return {
        ok: false,
        reason: 'Composite token must have either source or parts, not both',
      };
    }
    if (!withSource && !withParts) {
      return {
        ok: false,
        reason: 'Composite token must have either source or parts',
      };
    }
    const allowed = withSource
      ? COMPOSITE_SOURCE_VALUE_KEYS
      : COMPOSITE_PARTS_VALUE_KEYS;
    if (Object.keys(value).some((key) => !allowed.has(key))) {
      return { ok: false, reason: 'Composite Token value has unknown fields' };
    }
    return { ok: true };
  }

  if (typeof Reflect.get(value, 'source') !== 'string') {
    return { ok: false, reason: 'Primitive token must have a source string' };
  }

  const allowed = type === 'color' ? COLOR_TOKEN_VALUE_KEYS : PRIMITIVE_TOKEN_VALUE_KEYS;
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    return { ok: false, reason: 'Token value has unknown fields' };
  }

  const modifier = Reflect.get(value, 'modifier');
  if (modifier !== undefined && type !== 'color') {
    return {
      ok: false,
      reason: `Modifier is only allowed on color tokens, not '${type}'`,
    };
  }

  return { ok: true };
}

/**
 * Validate a variable name (leaf, not path). Checks: non-empty after trim,
 * no `/` or `{` or `}` or whitespace-only. Paths use `.` as separators — the
 * leaf segment may contain letters/digits/underscore/hyphen.
 */
export function validateName(name: unknown): ValidationResult {
  if (typeof name !== 'string') {
    return { ok: false, reason: 'Name must be a string' };
  }
  if (!isWellFormedUtf16(name)) {
    return {
      ok: false,
      reason: 'Name must be well-formed UTF-16',
      code: 'MalformedUtf16',
    };
  }
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, reason: 'Name cannot be empty' };
  if (/[{}/\\]/.test(trimmed)) return { ok: false, reason: 'Name cannot contain { } / or \\' };
  return { ok: true };
}

/** Validate a Set name, whose `/` separators form derived presentation folders. */
export function validateSetName(name: unknown): ValidationResult {
  if (typeof name !== 'string') {
    return { ok: false, reason: 'Name must be a string' };
  }
  if (!isWellFormedUtf16(name)) {
    return {
      ok: false,
      reason: 'Name must be well-formed UTF-16',
      code: 'MalformedUtf16',
    };
  }
  const segments = name.split('/');
  if (segments.some((segment) => !segment.trim())) {
    return { ok: false, reason: 'Set name folder segments cannot be empty' };
  }
  if (/[{}\\]/.test(name)) return { ok: false, reason: 'Name cannot contain { } or \\' };
  return { ok: true };
}

export function validateVariablePath(path: unknown): ValidationResult {
  if (typeof path !== 'string') {
    return { ok: false, reason: 'Variable path must be a string' };
  }
  if (!isWellFormedUtf16(path)) {
    return {
      ok: false,
      reason: 'Variable path must be well-formed UTF-16',
      code: 'MalformedUtf16',
    };
  }
  if (!path.trim()) return { ok: false, reason: 'Variable path cannot be empty' };
  return { ok: true };
}
