import { z } from 'zod';
import {
  DEFAULT_TEXT_CREATION_DEFAULTS,
  MAX_TEXT_FONT_SIZE,
  MIN_TEXT_FONT_SIZE,
  TEXT_CREATION_DEFAULT_FIELDS,
  type TextCreationDefaultField,
  type LetterSpacingValue,
  type LineHeightValue,
  type TextCreationDefaults,
} from '@repo/engine/nodes';
import {
  editorSessionStorage,
  type EditorSessionStorage,
} from '@/features/editor/core/storage/editorSessionStorage';

export const TEXT_CREATION_DEFAULTS_KEY = 'textCreationDefaults';

const finiteNumberSchema = z.number().finite();

const lineHeightSchema: z.ZodType<LineHeightValue> = z.discriminatedUnion(
  'unit',
  [
    z.object({ unit: z.literal('auto') }).strict(),
    z
      .object({ unit: z.literal('px'), value: finiteNumberSchema })
      .strict(),
    z
      .object({ unit: z.literal('percent'), value: finiteNumberSchema })
      .strict(),
  ],
);

const letterSpacingSchema: z.ZodType<LetterSpacingValue> =
  z.discriminatedUnion('unit', [
    z
      .object({ unit: z.literal('px'), value: finiteNumberSchema })
      .strict(),
    z
      .object({ unit: z.literal('percent'), value: finiteNumberSchema })
      .strict(),
  ]);

const textCreationDefaultsSchema: z.ZodType<TextCreationDefaults> = z
  .object({
    fontFamily: z.string().refine((value) => value.trim().length > 0),
    fontWeight: finiteNumberSchema,
    fontSize: finiteNumberSchema
      .min(MIN_TEXT_FONT_SIZE)
      .max(MAX_TEXT_FONT_SIZE),
    lineHeight: lineHeightSchema,
    letterSpacing: letterSpacingSchema,
    horizontalAlignment: z.enum(['left', 'center', 'right']),
    verticalAlignment: z.enum(['top', 'middle', 'bottom']),
  })
  .strict();

interface StoredTextCreationDefaults {
  version: 1;
  value: TextCreationDefaults;
}

const storedTextCreationDefaultsSchema: z.ZodType<StoredTextCreationDefaults> =
  z
    .object({
      version: z.literal(1),
      value: textCreationDefaultsSchema,
    })
    .strict();

type UnitValue = LineHeightValue | LetterSpacingValue;

function unitValuesEqual(left: UnitValue, right: UnitValue): boolean {
  if (left.unit !== right.unit) return false;
  if (left.unit === 'auto') return true;
  return right.unit !== 'auto' && left.value === right.value;
}

function fieldValuesEqual(
  field: TextCreationDefaultField,
  left: TextCreationDefaults,
  right: TextCreationDefaults,
): boolean {
  if (field === 'lineHeight') {
    return unitValuesEqual(left.lineHeight, right.lineHeight);
  }
  if (field === 'letterSpacing') {
    return unitValuesEqual(left.letterSpacing, right.letterSpacing);
  }
  return Object.is(left[field], right[field]);
}

function defaultsEqual(
  left: TextCreationDefaults,
  right: TextCreationDefaults,
): boolean {
  return TEXT_CREATION_DEFAULT_FIELDS.every((field) =>
    fieldValuesEqual(field, left, right),
  );
}

export interface TextCreationDefaultsStore {
  getCurrent(): TextCreationDefaults;
  capture(value: TextCreationDefaults): boolean;
  resetToBaseline(): void;
}

export function createTextCreationDefaultsStore(
  storage: EditorSessionStorage = editorSessionStorage,
): TextCreationDefaultsStore {
  let initialized = false;
  let current: TextCreationDefaults = DEFAULT_TEXT_CREATION_DEFAULTS;

  const initialize = (): TextCreationDefaults => {
    if (initialized) return current;
    initialized = true;

    try {
      current =
        storage.read(
          TEXT_CREATION_DEFAULTS_KEY,
          storedTextCreationDefaultsSchema,
        )?.value ?? DEFAULT_TEXT_CREATION_DEFAULTS;
    } catch {
      current = DEFAULT_TEXT_CREATION_DEFAULTS;
    }
    return current;
  };

  return {
    getCurrent: initialize,
    capture(value) {
      if (defaultsEqual(initialize(), value)) return false;

      current = value;
      try {
        storage.write(TEXT_CREATION_DEFAULTS_KEY, {
          version: 1,
          value,
        } satisfies StoredTextCreationDefaults);
      } catch {
        // Memory remains authoritative for the current session.
      }
      return true;
    },
    resetToBaseline() {
      initialized = true;
      current = DEFAULT_TEXT_CREATION_DEFAULTS;
      try {
        storage.remove(TEXT_CREATION_DEFAULTS_KEY);
      } catch {
        // Memory remains authoritative for the current session.
      }
    },
  };
}

export const textCreationDefaultsStore = createTextCreationDefaultsStore();
