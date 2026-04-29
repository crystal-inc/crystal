import type { VariableType, AnyVariableValue } from './types';
import { hasSource, hasParts } from './predicates';

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/**
 * Validate an AnyVariableValue about to be assigned to a variable of the given type.
 * Checks structural invariants:
 * - Modifier only allowed on color tokens.
 * - Composite tokens must have either `source` or `parts`, not both.
 * - Source strings must be non-empty.
 */
export function validateVariableValue(type: VariableType, value: AnyVariableValue): ValidationResult {
  if (value.type !== type) {
    return { ok: false, reason: `Token type '${value.type}' does not match variable type '${type}'` };
  }

  if (type === 'typography' || type === 'boxShadow' || type === 'border') {
    const withSource = hasSource(value);
    const withParts = hasParts(value);
    if (withSource && withParts) {
      return { ok: false, reason: 'Composite token must have either source or parts, not both' };
    }
    if (!withSource && !withParts) {
      return { ok: false, reason: 'Composite token must have either source or parts' };
    }
    return { ok: true };
  }

  if (!hasSource(value)) {
    return { ok: false, reason: 'Primitive token must have a source string' };
  }

  const modifier = (value as { modifier?: unknown }).modifier;
  if (modifier !== undefined && type !== 'color') {
    return { ok: false, reason: `Modifier is only allowed on color tokens, not '${type}'` };
  }

  return { ok: true };
}

/**
 * Validate a variable name (leaf, not path). Checks: non-empty after trim,
 * no `/` or `{` or `}` or whitespace-only. Paths use `.` as separators — the
 * leaf segment may contain letters/digits/underscore/hyphen.
 */
export function validateName(name: string): ValidationResult {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, reason: 'Name cannot be empty' };
  if (/[{}/\\]/.test(trimmed)) return { ok: false, reason: 'Name cannot contain { } / or \\' };
  return { ok: true };
}
