import type { TokenType } from '../types';

/**
 * Discriminator for fields whose value type is a tagged union with a `unit`
 * tag (e.g. `{ unit: 'auto' } | { unit: 'px'; value } | { unit: 'percent'; value }`).
 * Plain numeric fields whose unit is implicit (px) omit `units` entirely.
 */
export type UnitKind = 'auto' | 'px' | 'percent';

/**
 * Single source of truth for `text` binding fields. Every other text-field
 * projection in this package (the `TextField` literal union, the
 * expected-type lookup, the inverse token-type → field lookup, the
 * `TYPOGRAPHY_FIELDS` composite-binding fanout) is derived from this table.
 *
 *  - `tokenType`: token type a binding to this field must have.
 *  - `inTypography`: whether composite `typography` binding fans out to this
 *    field. (`content` is excluded — string text content isn't part of a
 *    typography token.)
 *  - `storage`: where the bound value is physically stored in the PM model.
 *    - `'mark'`           — stamped as a run-level mark via `applyMarkToYFragment`
 *    - `'paragraph-attr'` — written as a paragraph node attr via `applyParagraphAttrToYFragment`
 *    - `'container'`      — written to the TextComponent bag via `graph.updateComponent`
 *    - `'content'`        — text content write-back (no-op on the typography path)
 *  - `units` (optional): when the field's stored value is a tagged unit union
 *    (e.g. `lineHeight`, `letterSpacing`), lists the unit tags the field
 *    accepts. Plain numeric fields (`fontSize`, `paragraphSpacing`, ...) omit
 *    `units` — they're implicit px.
 *
 * @example
 * TEXT_FIELD_SCHEMA = {
 *   fontSize: { tokenType: 'fontSize', inTypography: true, storage: 'mark' },
 *   content:  { tokenType: 'string',   inTypography: false, storage: 'content' },
 *   // ...
 * }
 */
export const TEXT_FIELD_SCHEMA = {
  fontSize: { tokenType: 'fontSize', inTypography: true, storage: 'mark' },
  fontFamily: {
    tokenType: 'fontFamily',
    inTypography: true,
    storage: 'mark',
  },
  fontWeight: {
    tokenType: 'fontWeight',
    inTypography: true,
    storage: 'mark',
  },
  lineHeight: {
    tokenType: 'lineHeight',
    inTypography: true,
    storage: 'mark',
    units: ['auto', 'px', 'percent'] as const,
  },
  letterSpacing: {
    tokenType: 'letterSpacing',
    inTypography: true,
    storage: 'mark',
    units: ['px', 'percent'] as const,
  },
  paragraphSpacing: {
    tokenType: 'paragraphSpacing',
    inTypography: true,
    storage: 'paragraph-attr',
  },
  paragraphIndent: {
    tokenType: 'paragraphIndent',
    inTypography: true,
    storage: 'paragraph-attr',
  },
  textCase: { tokenType: 'textCase', inTypography: true, storage: 'mark' },
  textDecoration: {
    tokenType: 'textDecoration',
    inTypography: true,
    storage: 'mark',
  },
  content: { tokenType: 'string', inTypography: false, storage: 'content' },
} as const satisfies Record<
  string,
  {
    tokenType: TokenType;
    inTypography: boolean;
    storage: 'mark' | 'paragraph-attr' | 'container' | 'content';
    units?: readonly UnitKind[];
  }
>;

export type TextField = keyof typeof TEXT_FIELD_SCHEMA;

const SCHEMA_ENTRIES = Object.entries(TEXT_FIELD_SCHEMA) as ReadonlyArray<
  [TextField, (typeof TEXT_FIELD_SCHEMA)[TextField]]
>;

/**
 * field → token type the binding requires.
 *
 * @example
 * EXPECTED_TYPE_FOR_TEXT_FIELD = {
 *   fontSize: 'fontSize',
 *   content:  'string',
 *   // ...
 * }
 */
export const EXPECTED_TYPE_FOR_TEXT_FIELD: Readonly<
  Record<TextField, TokenType>
> = Object.fromEntries(
  SCHEMA_ENTRIES.map(([field, meta]) => [field, meta.tokenType]),
) as Record<TextField, TokenType>;

/**
 * Inverse lookup: token type → text field that accepts it. Only typography
 * fields participate — `content` (tokenType `string`) is intentionally
 * absent so generic string tokens don't auto-bind to text content via the
 * "Apply as…" heuristic.
 *
 * @example
 * TEXT_FIELD_FOR_TOKEN_TYPE = {
 *   fontSize:    'fontSize',
 *   lineHeight:  'lineHeight',
 *   // ...
 *   // string is intentionally absent.
 * }
 */
export const TEXT_FIELD_FOR_TOKEN_TYPE: Readonly<
  Partial<Record<TokenType, TextField>>
> = Object.fromEntries(
  SCHEMA_ENTRIES.filter(([, meta]) => meta.inTypography).map(
    ([field, meta]) => [meta.tokenType, field],
  ),
);

/**
 * Sub-fields a composite `typography` token fans out to.
 *
 * @example
 * TYPOGRAPHY_FIELDS = [
 *   { kind: 'text', field: 'fontSize' },
 *   { kind: 'text', field: 'fontFamily' },
 *   // ...
 * ]
 */
export const TYPOGRAPHY_FIELDS: ReadonlyArray<{
  kind: 'text';
  field: TextField;
}> = SCHEMA_ENTRIES.filter(([, meta]) => meta.inTypography).map(([field]) => ({
  kind: 'text',
  field,
}));
