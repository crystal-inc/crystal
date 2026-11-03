import { z } from 'zod';
import type { TokenType } from './types';
import type { TokenRegistryDefinition } from './registryCompiler';
import { compositeFieldApplies } from './compositeFieldApplicability';

const UNKNOWN_FIELD = 'unknown value field';
function storedString(label: string, allowEmpty = false) {
  const message = `invalid ${label}`;
  const schema = z.string({
    required_error: message,
    invalid_type_error: message,
  });
  return allowEmpty ? schema : schema.min(1, message);
}
const sourceShape = { type: z.string(), source: storedString('source', true) };
const primitiveTokenValueSchema = z
  .object(sourceShape, { errorMap: () => ({ message: 'invalid value' }) })
  .strict(UNKNOWN_FIELD);
export const colorSpaceSchema = z.enum(['srgb', 'hsl', 'lch', 'p3'], {
  errorMap: () => ({ message: 'unknown modifier color space' }),
});
const modifierFields = {
  value: storedString('modifier value'),
  space: colorSpaceSchema,
};
export const colorModifierSchema = z.discriminatedUnion(
  'type',
  [
    z
      .object({ ...modifierFields, type: z.literal('lighten') })
      .strict(UNKNOWN_FIELD),
    z
      .object({ ...modifierFields, type: z.literal('darken') })
      .strict(UNKNOWN_FIELD),
    z
      .object({ ...modifierFields, type: z.literal('alpha') })
      .strict(UNKNOWN_FIELD),
    z
      .object({
        ...modifierFields,
        type: z.literal('mix'),
        color: storedString('modifier color'),
      })
      .strict(UNKNOWN_FIELD),
  ],
  {
    errorMap: (issue) => ({
      message:
        issue.code === 'invalid_type'
          ? 'invalid color modifier'
          : 'unknown color modifier',
    }),
  },
);
// Authoring validates modifier semantics after checking the outer value envelope.
const colorEnvelopeSchema = primitiveTokenValueSchema.extend({
  modifier: z.unknown().optional(),
});
const compositePartsEnvelopeSchema = z
  .object({
    type: z.string(),
    parts: z.unknown().refine((value) => value !== undefined),
  })
  .strict(UNKNOWN_FIELD);
function sourceOrPartsSchema<
  Source extends z.AnyZodObject,
  Parts extends z.AnyZodObject,
>(sourceSchema: Source, partsSchema: Parts) {
  return z
    .custom<Record<string, unknown>>(
      (value) =>
        value !== null && typeof value === 'object' && !Array.isArray(value),
      { message: 'invalid value' },
    )
    .transform((value, context): z.output<Source> | z.output<Parts> => {
      const hasSource = Object.prototype.hasOwnProperty.call(value, 'source');
      const hasParts = Object.prototype.hasOwnProperty.call(value, 'parts');
      if (hasSource === hasParts) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'composite requires exactly one of source or parts',
        });
        return z.NEVER;
      }
      const result = (hasSource ? sourceSchema : partsSchema).safeParse(value);
      if (!result.success) {
        for (const issue of result.error.issues) context.addIssue(issue);
        return z.NEVER;
      }
      return result.data;
    });
}
const compositeEnvelopeSchema = sourceOrPartsSchema(
  primitiveTokenValueSchema,
  compositePartsEnvelopeSchema,
);

export function tokenValueEnvelopeSchema(type: TokenType) {
  if (type === 'color') return colorEnvelopeSchema;
  return type === 'typography' || type === 'effect' || type === 'stroke'
    ? compositeEnvelopeSchema
    : primitiveTokenValueSchema;
}

/** Storage checks structure only: broken references and unfinished source text remain serializable. */
export function persistedTokenValueSchema(definition: TokenRegistryDefinition) {
  const type = z.literal(definition.type, {
    errorMap: () => ({ message: 'mismatched type' }),
  });
  const source = primitiveTokenValueSchema.extend({ type });
  if (definition.value.kind !== 'composite') {
    return definition.type === 'color'
      ? source.extend({ modifier: colorModifierSchema.optional() })
      : source;
  }
  const fields = definition.value.fields;
  const shape = Object.fromEntries(
    fields.map((field) => [
      field.key,
      storedString(
        definition.type === 'effect'
          ? `effect ${field.key}`
          : `${definition.type} part`,
      ).optional(),
    ]),
  );
  const parts = z
    .object(shape, {
      errorMap: () => ({
        message: `invalid ${definition.type === 'effect' ? 'effect part' : `${definition.type} parts`}`,
      }),
    })
    .strict(UNKNOWN_FIELD)
    .superRefine((part, context) => {
      const applicable = fields.filter((field) =>
        compositeFieldApplies(field, part),
      );
      for (const key of Object.keys(part)) {
        if (!applicable.some((field) => field.key === key))
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: UNKNOWN_FIELD,
          });
      }
      // Effect variants own required, conditional fields; other stored composites may be partial.
      if (definition.type !== 'effect') return;
      const kind = applicable.find((field) => field.key === 'type');
      if (!kind?.options?.includes(part.type ?? ''))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['type'],
          message: 'unknown effect type',
        });
      for (const field of applicable) {
        if (field.required && part[field.key] === undefined)
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field.key],
            message: `invalid effect ${field.key}`,
          });
      }
    });
  return sourceOrPartsSchema(
    source,
    compositePartsEnvelopeSchema.extend({ type, parts }),
  );
}
