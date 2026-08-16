import {
  TOKEN_DOMAIN,
  type TokenCompositeField,
  type TokenType,
  type TokenTypeSummary,
} from '@repo/engine/tokens';
import { getDefaultVariableValue } from '@repo/engine/variables';

/**
 * How the Tokens surfaces read the registry's NEUTRAL AUTHORING SCHEMA.
 *
 * The basic panel and the advanced manager consume ONE value-editor vocabulary. That vocabulary is `TokenTypeSummary.authoring` (which control a
 * type is authored with) plus `TokenTypeSummary.value` (which fields a
 * composite type carries) — never a hand-maintained per-type list in the
 * product. Adding a Token type to the engine registry is what teaches both
 * surfaces to author it; nothing here has to change.
 */

const SUMMARY_BY_TYPE: ReadonlyMap<TokenType, TokenTypeSummary> = new Map(
  TOKEN_DOMAIN.types.map((summary) => [summary.type, summary]),
);

/**
 * The registry summary for a type, or `undefined` when the registry has none.
 *
 * The lenient read, for DISPLAY: a stored record carrying an unregistered type
 * is corrupt data, and a surface listing it should still be able to name it
 * rather than take the list down.
 */
export function findTokenTypeSummary(
  type: string,
): TokenTypeSummary | undefined {
  return SUMMARY_BY_TYPE.get(type as TokenType);
}

/**
 * The registry summary for a concrete Token type.
 *
 * The strict read, for AUTHORING. The registry is exhaustive over `TokenType`
 * (pinned at compile time in the engine), so a lookup for a well-formed type
 * always hits — and an authoring surface has nothing honest to render for a
 * type the registry never declared, so this throws rather than invent a shape.
 */
export function tokenTypeSummary(type: TokenType): TokenTypeSummary {
  const summary = findTokenTypeSummary(type);
  if (!summary) throw new Error(`Unregistered Token type: ${String(type)}`);
  return summary;
}

/**
 * One composite entry: a registry field key → its authored source.
 *
 * Values are optional because every engine parts type declares its fields that
 * way (`TypographyParts.fontFamily?: string`, …). Saying `string` here instead
 * would leave this type genuinely non-overlapping with the engine's, which is
 * what forced callers into a double assertion rather than a single narrowing
 * one — a cast that says "trust me" where the types actually disagreed.
 */
export type CompositeEntry = Readonly<Record<string, string | undefined>>;

/**
 * A composite Token's value as the editors read it.
 *
 * Either a whole-composite `{reference}` or the parts — and every PART is a
 * source string whatever its declared type, which is what lets one editor serve
 * Typography, Border and Box Shadow. The engine's per-type `parts` shapes are
 * this record narrowed per type.
 */
export interface CompositeValue {
  readonly type: TokenType;
  readonly source?: string;
  readonly parts?: CompositeEntry | readonly CompositeEntry[];
}

/** The composite field schema of a composite Token type, in registry order. */
export function compositeFieldsOf(
  type: TokenType,
): readonly TokenCompositeField[] {
  const { value } = tokenTypeSummary(type);
  return value.kind === 'composite' ? value.fields : [];
}

/** Whether a composite type carries one entry or a list of them. */
export function compositeCardinality(type: TokenType): 'one' | 'one-or-many' {
  const { value } = tokenTypeSummary(type);
  return value.kind === 'composite' ? value.cardinality : 'one';
}

/** Which control authors one composite field. */
export type CompositeFieldControl =
  | { readonly kind: 'select'; readonly options: readonly string[] }
  | { readonly kind: 'color' }
  | { readonly kind: 'number' }
  | { readonly kind: 'text' }
  | { readonly kind: 'toggle' };

/**
 * The control for one composite field, taken from the field's own declaration
 * and then from its Token type's authoring schema — so a field is authored the
 * same way the standalone Token of that type is.
 *
 * A field declaring `options` is enumerated regardless of its type: that is the
 * narrower statement, and it is how Box Shadow's `type`/`blendMode` and
 * Border's `style` restrict an otherwise free `string`.
 *
 * Enumerated options come from the REGISTRY rather than from a product list,
 * and that is load-bearing beyond tidiness. `textCase` / `textDecoration` speak
 * the engine text schema's vocabulary (`upper`, `strike`, `underline-strike`),
 * which the renderer's painter matches exactly; a product-side list that drifted
 * to CSS spellings (`uppercase`, `strikethrough`) would resolve through
 * writeBack untranslated and the painter would silently skip the transform.
 */
export function compositeFieldControl(
  field: TokenCompositeField,
): CompositeFieldControl {
  if (field.options) return { kind: 'select', options: field.options };
  const { authoring } = tokenTypeSummary(field.type);
  switch (authoring.kind) {
    case 'color':
      return { kind: 'color' };
    case 'number-source':
      return { kind: 'number' };
    case 'toggle':
      return { kind: 'toggle' };
    case 'select':
      return { kind: 'select', options: authoring.options };
    case 'text':
      return { kind: 'text' };
    case 'fields':
      // A composite-typed field. Every composite PART is stored as a single
      // source string, so the only content it can hold is a literal or a
      // `{reference}` — which is exactly what the text source input authors.
      return { kind: 'text' };
  }
}

/**
 * What a composite field falls back to when its authored source is cleared.
 *
 * An OPTIONAL field falls back to nothing: a part the author never filled in
 * must create no binding at all, so "cleared" has to mean absent
 * rather than empty. A REQUIRED field falls back to the registry's own default
 * — an enumerated one to its first option, everything else to its type's
 * default source.
 */
export function defaultCompositeFieldSource(
  field: TokenCompositeField,
  control: CompositeFieldControl = compositeFieldControl(field),
): string {
  if (!field.required) return '';
  if (control.kind === 'select') return control.options[0] ?? '';
  const value = getDefaultVariableValue(field.type);
  return 'source' in value && typeof value.source === 'string'
    ? value.source
    : '';
}

/**
 * A composite field's label, derived from its registry key.
 *
 * Derived rather than mapped: a field the registry adds is labelled without a
 * second list to keep in step. `fontFamily` → "Font family", `x` → "X",
 * `blendMode` → "Blend mode".
 */
export function compositeFieldLabel(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
