import type { VariableType } from '../types';

/**
 * Single source of truth for `text` binding fields. Every other text-field
 * projection in this package (the `TextField` literal union, the
 * expected-type lookup, the inverse variable-type → field lookup, the
 * `TYPOGRAPHY_FIELDS` composite-binding fanout) is derived from this table.
 *
 *  - `variableType`: variable type a binding to this field must have.
 *  - `inTypography`: whether composite `typography` binding fans out to this
 *    field. (`content` is excluded — string text content isn't part of a
 *    typography token.)
 *
 * @example
 * TEXT_FIELD_SCHEMA = {
 *   fontSize: { variableType: 'fontSize', inTypography: true },
 *   content:  { variableType: 'string',   inTypography: false },
 *   // ...
 * }
 */
export const TEXT_FIELD_SCHEMA = {
  fontSize:         { variableType: 'fontSize',         inTypography: true  },
  fontFamily:       { variableType: 'fontFamily',       inTypography: true  },
  fontWeight:       { variableType: 'fontWeight',       inTypography: true  },
  lineHeight:       { variableType: 'lineHeight',       inTypography: true  },
  letterSpacing:    { variableType: 'letterSpacing',    inTypography: true  },
  paragraphSpacing: { variableType: 'paragraphSpacing', inTypography: true  },
  textCase:         { variableType: 'textCase',         inTypography: true  },
  textDecoration:   { variableType: 'textDecoration',   inTypography: true  },
  content:          { variableType: 'string',           inTypography: false },
} as const satisfies Record<string, { variableType: VariableType; inTypography: boolean }>;

export type TextField = keyof typeof TEXT_FIELD_SCHEMA;

const SCHEMA_ENTRIES = Object.entries(TEXT_FIELD_SCHEMA) as ReadonlyArray<
  [TextField, (typeof TEXT_FIELD_SCHEMA)[TextField]]
>;

/**
 * field → variable type the binding requires.
 *
 * @example
 * EXPECTED_TYPE_FOR_TEXT_FIELD = {
 *   fontSize: 'fontSize',
 *   content:  'string',
 *   // ...
 * }
 */
export const EXPECTED_TYPE_FOR_TEXT_FIELD: Readonly<Record<TextField, VariableType>> =
  Object.fromEntries(SCHEMA_ENTRIES.map(([field, meta]) => [field, meta.variableType])) as Record<
    TextField,
    VariableType
  >;

/**
 * Inverse lookup: variable type → text field that accepts it. Only typography
 * fields participate — `content` (variableType `string`) is intentionally
 * absent so generic string variables don't auto-bind to text content via the
 * "Apply as…" heuristic.
 *
 * @example
 * TEXT_FIELD_FOR_VARIABLE_TYPE = {
 *   fontSize:    'fontSize',
 *   lineHeight:  'lineHeight',
 *   // ...
 *   // string is intentionally absent.
 * }
 */
export const TEXT_FIELD_FOR_VARIABLE_TYPE: Readonly<Partial<Record<VariableType, TextField>>> =
  Object.fromEntries(
    SCHEMA_ENTRIES.filter(([, meta]) => meta.inTypography).map(([field, meta]) => [
      meta.variableType,
      field,
    ]),
  );

/**
 * Sub-fields a composite `typography` variable fans out to.
 *
 * @example
 * TYPOGRAPHY_FIELDS = [
 *   { kind: 'text', field: 'fontSize' },
 *   { kind: 'text', field: 'fontFamily' },
 *   // ...
 * ]
 */
export const TYPOGRAPHY_FIELDS: ReadonlyArray<{ kind: 'text'; field: TextField }> =
  SCHEMA_ENTRIES.filter(([, meta]) => meta.inTypography).map(([field]) => ({
    kind: 'text',
    field,
  }));
