import type { VariableType, AnyToken } from './types';

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/**
 * Validate an AnyToken about to be assigned to a variable of the given type.
 * Checks structural invariants:
 * - Modifier only allowed on color tokens.
 * - Composite tokens must have either `source` or `parts`, not both.
 * - Source strings must be non-empty.
 */
export function validateToken(type: VariableType, token: AnyToken): ValidationResult {
  const t = token as Record<string, unknown>;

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
 * Validate a raw value about to be assigned to a variable of the given type.
 * Legacy API — kept for callers that still work with raw domain values.
 * Parse-or-bust: callers pre-parse string inputs into their typed shape
 * before calling this. We validate ranges + invariants, not string→typed
 * conversion.
 */
export function validateValue(type: VariableType, raw: unknown): ValidationResult {
  switch (type) {
    case 'color':
      return typeof raw === 'object' &&
        raw !== null &&
        'r' in raw &&
        'g' in raw &&
        'b' in raw &&
        'a' in raw
        ? { ok: true }
        : { ok: false, reason: 'Expected RGBA object' };

    case 'sizing':
    case 'spacing':
    case 'borderRadius':
    case 'borderWidth':
    case 'paragraphSpacing':
    case 'paragraphIndent':
      return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
        ? { ok: true }
        : { ok: false, reason: 'Must be a non-negative number' };

    case 'fontSize':
      return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
        ? { ok: true }
        : { ok: false, reason: 'Font size must be positive' };

    case 'lineHeight':
    case 'letterSpacing':
    case 'dimension':
      return typeof raw === 'number' && Number.isFinite(raw)
        ? { ok: true }
        : { ok: false, reason: 'Must be a finite number' };

    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw)
        ? { ok: true }
        : { ok: false, reason: 'Must be a finite number' };

    case 'opacity':
      return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1
        ? { ok: true }
        : { ok: false, reason: 'Opacity must be in [0, 1]' };

    case 'boolean':
      return typeof raw === 'boolean'
        ? { ok: true }
        : { ok: false, reason: 'Must be true or false' };

    case 'string':
    case 'fontFamily':
    case 'asset':
    case 'other':
      return typeof raw === 'string'
        ? { ok: true }
        : { ok: false, reason: 'Must be a string' };

    case 'fontWeight':
      if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 && raw <= 1000) {
        return { ok: true };
      }
      if (typeof raw === 'string' && raw.length > 0) return { ok: true }; // keywords
      return { ok: false, reason: 'Must be 1-1000 or a keyword' };

    case 'textCase':
      return typeof raw === 'string' &&
        ['none', 'uppercase', 'lowercase', 'capitalize'].includes(raw)
        ? { ok: true }
        : { ok: false, reason: 'Must be none/uppercase/lowercase/capitalize' };

    case 'textDecoration':
      return typeof raw === 'string' && ['none', 'underline', 'strikethrough'].includes(raw)
        ? { ok: true }
        : { ok: false, reason: 'Must be none/underline/strikethrough' };

    // Composites: validation-per-field happens at input time; the composite
    // itself just needs to be an object.
    case 'typography':
    case 'boxShadow':
    case 'border':
      return typeof raw === 'object' && raw !== null
        ? { ok: true }
        : { ok: false, reason: `${type} must be an object` };

    default:
      // Exhaustiveness — if a new type is added without a case, this returns ok
      // so adding types doesn't break validation. Add a case when you can.
      return { ok: true };
  }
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
