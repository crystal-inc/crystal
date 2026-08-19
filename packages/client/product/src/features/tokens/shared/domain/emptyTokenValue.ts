import {
  getDefaultTokenValue,
  hasSource,
  type TokenCompositeField,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';
import {
  compositeFieldControl,
  compositeFieldLabel,
  compositeFieldsOf,
  tokenTypeSummary,
  type CompositeEntry,
  type CompositeValue,
} from './tokenAuthoring';

/**
 * What a NEW Token opens holding, and when that is still nothing.
 *
 * A Token used to open on its registry `defaultValue`, so a new Number arrived
 * holding `0` and saved cleanly — which means someone who never looked at the
 * Value field shipped `spacing.large = 0`, a value nobody chose and nothing can
 * tell apart from one somebody did. The form now opens EMPTY and refuses to
 * save until the author says what the Token is worth; `firstEmptyValueLabel` is
 * the other half of that, and `useTokenDraft` reads it exactly where it already
 * reads the name validators.
 *
 * The registry default is still where the seed comes from — it is TRANSFORMED
 * rather than replaced, so every slot that keeps its default keeps the one the
 * registry authored (Shadow's translucent `#00000040`, not a generic black).
 *
 * This is a CREATE-time rule. Editing an existing Token opens on that Token's
 * real value, which is not a default, and adding an entry to a composite that
 * is already being filled in still starts from the registry defaults — the
 * accident this guards against is the untouched form, not every blank slot.
 */

/** The Value field's own label, so a message names the control the author sees. */
const VALUE_LABEL = 'Value';

/**
 * Whether a control is one the author TYPES INTO.
 *
 * This is the whole of the exemption. A typed-in field HAS a blank state, and
 * blank there says "nothing chosen yet" — so opening on someone else's number
 * is a value that can ship by accident. An ENUMERATED field has no such state:
 * its legal values are a closed set the registry declares, none of them is
 * blank, and a select rendering nothing would be a control with no answer
 * rather than an honest empty one. `textCase` opening on `none` is not a guess
 * about what the designer meant — it is one of the four things the field can
 * ever say, chosen by the registry that declared them.
 *
 * Colour is exempt too, for a different reason: see the note in
 * `emptyTokenValue`.
 */
function isTypedAtomicAuthoring(kind: string): boolean {
  return kind === 'number-source' || kind === 'text';
}

/** The same question for one composite part, in the control vocabulary. */
function isTypedFieldControl(kind: string): boolean {
  return kind === 'number' || kind === 'text';
}

/**
 * The value the create form opens holding for `type`.
 *
 * Every slot the author types into starts blank; enumerated slots and colours
 * keep the registry's own default.
 *
 * COLOUR keeps its default deliberately. A swatch has to paint something and a
 * picker has to open on something, and neither the value shape (`source` is a
 * colour string) nor `Paint` / `ColorSwatch` / the picker has an "absent"
 * state — so an empty colour would have to be invented across all four, and
 * would still render as the black it claims not to be. That is a real cost for
 * a field whose value you cannot fail to notice: you pick a colour by LOOKING
 * at it, where a `0` in a spacing field is exactly what an untouched field
 * looks like.
 */
export function emptyTokenValue(type: TokenType): TokenValue {
  const seeded = getDefaultTokenValue(type);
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
  const fields = compositeFieldsOf(type);
  const parts = composite.parts;
  return {
    type,
    parts: isEntryList(parts)
      ? parts.map((entry) => emptyCompositeEntry(fields, entry))
      : emptyCompositeEntry(fields, parts),
  } as TokenValue;
}

/**
 * `Array.isArray` alone does not narrow a `readonly T[] | T` union's other arm,
 * and a composite's parts are exactly that union — one entry, or a list of them.
 */
function isEntryList(
  parts: CompositeEntry | readonly CompositeEntry[],
): parts is readonly CompositeEntry[] {
  return Array.isArray(parts);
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
  const fields = compositeFieldsOf(type);
  for (const entry of isEntryList(parts) ? parts : [parts]) {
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
