import {
  compositeFieldsForParts,
  getDefaultTokenValue,
  hasSource,
  type TokenCompositeField,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';
import {
  compositeFieldControl,
  compositeFieldLabel,
  tokenTypeSummary,
  type CompositeEntry,
  type CompositeValue,
} from './tokenAuthoring';

/** The Value field's own label, so a message names the control the author sees. */
const VALUE_LABEL = 'Value';

function isTypedAtomicAuthoring(kind: string): boolean {
  return kind === 'number-source' || kind === 'text';
}

/** The same question for one composite part, in the control vocabulary. */
function isTypedFieldControl(kind: string): boolean {
  return kind === 'number' || kind === 'text';
}

/** Typography and Effect open with complete registry defaults. Other typed values start blank. */
const TYPES_WITH_CREATE_DEFAULTS: ReadonlySet<TokenType> = new Set([
  'typography',
  'effect',
]);

/** Initial value for a new token; explicit prefills and existing values take precedence. */
export function initialTokenValue(type: TokenType): TokenValue {
  const seeded = getDefaultTokenValue(type);
  if (TYPES_WITH_CREATE_DEFAULTS.has(type)) return seeded;
  const { authoring } = tokenTypeSummary(type);
  if (authoring.kind === 'fields') return emptyCompositeValue(type, seeded);
  return isTypedAtomicAuthoring(authoring.kind)
    ? ({ ...seeded, source: '' } as TokenValue)
    : seeded;
}

/** A composite's seed: each part follows its OWN kind by the same rule. */
function emptyCompositeValue(type: TokenType, seeded: TokenValue): TokenValue {
  const composite = seeded as CompositeValue;
  if (composite.parts === undefined) {
    // A default expressed as a whole-composite `{reference}` is itself typed
    // into, so it blanks like any other source.
    return composite.source === undefined
      ? seeded
      : ({ type, source: '' } as TokenValue);
  }
  const fields = compositeFieldsForParts(type, composite.parts);
  const parts = composite.parts;
  return {
    type,
    parts: emptyCompositeEntry(fields, parts),
  } as TokenValue;
}

function emptyCompositeEntry(
  fields: readonly TokenCompositeField[],
  entry: CompositeEntry,
): CompositeEntry {
  const next: Record<string, string> = {};
  for (const field of fields) {
    const source = entry[field.key];
    if (source === undefined) continue;
    if (!isTypedFieldControl(compositeFieldControl(field).kind)) {
      next[field.key] = source;
      continue;
    }
    // A part nobody filled in is ABSENT where the registry allows it and blank
    // where it does not — the same rule the composite editor writes on every
    // keystroke, so the seed is a state that editor can also produce.
    if (field.required) next[field.key] = '';
  }
  return next;
}

/**
 * The label of the first slot this value still has nothing in, or `null` once
 * every slot the type requires is filled.
 *
 * A LABEL rather than a boolean because a composite has several slots and
 * "Value cannot be empty" would not say which one is missing; the label is the
 * one the author is looking at, so the message points at a field on screen.
 */
export function firstEmptyValueLabel(
  type: TokenType,
  value: TokenValue,
): string | null {
  // Covers primitives and the whole-composite `{reference}` alike: one source
  // string is the entire value, so blank there is a blank Token.
  if (hasSource(value)) return value.source.trim() === '' ? VALUE_LABEL : null;

  const { authoring } = tokenTypeSummary(type);
  if (authoring.kind !== 'fields') return VALUE_LABEL;

  const parts = (value as CompositeValue).parts;
  if (parts === undefined) return VALUE_LABEL;
  const fields = compositeFieldsForParts(type, parts);
  for (const entry of [parts]) {
    for (const field of fields) {
      if (!field.required) continue;
      const source = entry[field.key];
      if (source === undefined || source.trim() === '') {
        return compositeFieldLabel(field.key);
      }
    }
  }
  return null;
}
