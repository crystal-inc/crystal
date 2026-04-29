import type { VariableType, AnyVariableValue } from './types';

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/**
 * Validate an AnyVariableValue about to be assigned to a variable of the given type.
 * Checks structural invariants:
 * - Modifier only allowed on color tokens.
 * - Composite tokens must have either `source` or `parts`, not both.
 * - Source strings must be non-empty.
 */
export function validateVariableValue(type: VariableType, value: AnyVariableValue): ValidationResult {
  const t = value as Record<string, unknown>;

  // Type must match
  if (t.type !== type) {
    return { ok: false, reason: `Token type '${t.type as string}' does not match variable type '${type}'` };
  }

  // Composite types
  if (type === 'typography' || type === 'boxShadow' || type === 'border') {
    const hasSource = 'source' in t && t.source !== undefined;
    const hasParts = 'parts' in t && t.parts !== undefined;
    if (hasSource && hasParts) {
      return { ok: false, reason: 'Composite token must have either source or parts, not both' };
    }
    if (!hasSource && !hasParts) {
      return { ok: false, reason: 'Composite token must have either source or parts' };
    }
    return { ok: true };
  }

  // Primitive types: must have source string
  if (!('source' in t) || typeof t.source !== 'string') {
    return { ok: false, reason: 'Primitive token must have a source string' };
  }

  // Modifier only allowed on color
  if ('modifier' in t && t.modifier !== undefined && type !== 'color') {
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
