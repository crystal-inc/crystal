import type { LetterSpacingValue, LineHeightValue } from './schema';
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT } from './fontDefaults';
import type { CreationPropertyFieldDefinitions } from '../typeConfig/types';

export const MIN_TEXT_FONT_SIZE = 1;
export const MAX_TEXT_FONT_SIZE = 100_000;
export const DEFAULT_TEXT_FONT_SIZE = 16;

export interface TextCreationProperties {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly fontSize: number;
  readonly lineHeight: LineHeightValue;
  readonly letterSpacing: LetterSpacingValue;
  readonly horizontalAlignment: 'left' | 'center' | 'right';
  readonly verticalAlignment: 'top' | 'middle' | 'bottom';
}

export type TextCreationPropertyField = keyof TextCreationProperties;
export type TextCreationPropertyValueSource =
  | 'mark'
  | 'paragraph-attr'
  | 'container';

/**
 * Canonical location of every value inherited by newly created text.
 *
 * The exhaustive `Record` is intentional: adding a field to
 * `TextCreationProperties` cannot compile until its source is classified here.
 * Product-owned resolvers may then iterate the exported field list without
 * maintaining an independent list of sticky properties.
 */
export const TEXT_CREATION_PROPERTY_FIELD_CONFIG = {
  fontFamily: {
    key: 'fontFamily',
    source: 'mark',
    parse: parseFontFamily,
    equals: (left: unknown, right: unknown) =>
      parsedValuesEqual(parseFontFamily, left, right),
  },
  fontWeight: {
    key: 'fontWeight',
    source: 'mark',
    parse: parseFontWeight,
    equals: (left: unknown, right: unknown) =>
      parsedValuesEqual(parseFontWeight, left, right),
  },
  fontSize: {
    key: 'fontSize',
    source: 'mark',
    parse: parseTextFontSize,
    equals: (left: unknown, right: unknown) =>
      parsedValuesEqual(parseTextFontSize, left, right),
  },
  lineHeight: {
    key: 'lineHeight',
    source: 'mark',
    parse: parseLineHeightValue,
    equals: (left: unknown, right: unknown) =>
      parsedValuesEqual(parseLineHeightValue, left, right, equalUnitValues),
  },
  letterSpacing: {
    key: 'letterSpacing',
    source: 'mark',
    parse: parseLetterSpacingValue,
    equals: (left: unknown, right: unknown) =>
      parsedValuesEqual(parseLetterSpacingValue, left, right, equalUnitValues),
  },
  horizontalAlignment: {
    key: 'horizontalAlignment',
    source: 'paragraph-attr',
    parse: parseHorizontalAlignment,
    equals: (left: unknown, right: unknown) =>
      parsedValuesEqual(parseHorizontalAlignment, left, right),
  },
  verticalAlignment: {
    key: 'verticalAlignment',
    source: 'container',
    parse: parseVerticalAlignment,
    equals: (left: unknown, right: unknown) =>
      parsedValuesEqual(parseVerticalAlignment, left, right),
  },
} as const satisfies Record<
  TextCreationPropertyField,
  { readonly source: TextCreationPropertyValueSource }
> &
  CreationPropertyFieldDefinitions<TextCreationProperties>;

export const TEXT_CREATION_PROPERTY_FIELDS: readonly TextCreationPropertyField[] =
  Object.keys(
    TEXT_CREATION_PROPERTY_FIELD_CONFIG,
  ) as TextCreationPropertyField[];

export const DEFAULT_TEXT_CREATION_PROPERTIES = {
  fontFamily: DEFAULT_FONT_FAMILY,
  fontWeight: DEFAULT_FONT_WEIGHT,
  fontSize: DEFAULT_TEXT_FONT_SIZE,
  lineHeight: { unit: 'auto' },
  letterSpacing: { unit: 'percent', value: 0 },
  horizontalAlignment: 'left',
  verticalAlignment: 'top',
} as const satisfies TextCreationProperties;

export function canonicalizeTextFontSize(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(MAX_TEXT_FONT_SIZE, Math.max(MIN_TEXT_FONT_SIZE, value));
}

function parseTextFontSize(value: unknown): number | null {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < MIN_TEXT_FONT_SIZE ||
    value > MAX_TEXT_FONT_SIZE
  ) {
    return null;
  }
  return value;
}

const FONT_WEIGHT_KEYWORDS: Readonly<Record<string, number>> = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  normal: 400,
  regular: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};

export function canonicalizeTextFontWeight(
  value: number | string,
): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (normalized.length === 0) return null;

  const keyword = FONT_WEIGHT_KEYWORDS[normalized];
  if (keyword !== undefined) return keyword;

  const numeric = Number(normalized);
  return Number.isFinite(numeric) ? numeric : null;
}

function isUnknownRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseLineHeightValue(value: unknown): LineHeightValue | null {
  if (!isUnknownRecord(value)) return null;
  if (value.unit === 'auto') {
    return Object.keys(value).length === 1 ? { unit: 'auto' } : null;
  }
  if (value.unit !== 'px' && value.unit !== 'percent') return null;
  if (Object.keys(value).length !== 2) return null;
  const numericValue = parseFiniteNumber(value.value);
  if (numericValue === null || numericValue < 0) return null;
  return { unit: value.unit, value: numericValue };
}

function parseLetterSpacingValue(value: unknown): LetterSpacingValue | null {
  if (!isUnknownRecord(value)) return null;
  if (value.unit !== 'px' && value.unit !== 'percent') return null;
  if (Object.keys(value).length !== 2) return null;
  const numericValue = parseFiniteNumber(value.value);
  if (numericValue === null) return null;
  return { unit: value.unit, value: numericValue };
}

function equalUnitValues(
  left: LineHeightValue | LetterSpacingValue,
  right: LineHeightValue | LetterSpacingValue,
): boolean {
  if (left.unit !== right.unit) return false;
  if (left.unit === 'auto' || right.unit === 'auto') return true;
  return left.value === right.value;
}

function parsedValuesEqual<Value>(
  parse: (value: unknown) => Value | null,
  left: unknown,
  right: unknown,
  equals: (left: Value, right: Value) => boolean = Object.is,
): boolean {
  const parsedLeft = parse(left);
  const parsedRight = parse(right);
  return (
    parsedLeft !== null &&
    parsedRight !== null &&
    equals(parsedLeft, parsedRight)
  );
}

function parseFontFamily(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function parseFontWeight(value: unknown): number | null {
  return typeof value === 'number' || typeof value === 'string'
    ? canonicalizeTextFontWeight(value)
    : null;
}

function parseHorizontalAlignment(
  value: unknown,
): TextCreationProperties['horizontalAlignment'] | null {
  return value === 'left' || value === 'center' || value === 'right'
    ? value
    : null;
}

function parseVerticalAlignment(
  value: unknown,
): TextCreationProperties['verticalAlignment'] | null {
  return value === 'top' || value === 'middle' || value === 'bottom'
    ? value
    : null;
}
