import type { LetterSpacingValue, LineHeightValue } from './schema';
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_WEIGHT } from './fontDefaults';

export const MIN_TEXT_FONT_SIZE = 1;
export const MAX_TEXT_FONT_SIZE = 100_000;
export const DEFAULT_TEXT_FONT_SIZE = 16;

export interface TextCreationDefaults {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly fontSize: number;
  readonly lineHeight: LineHeightValue;
  readonly letterSpacing: LetterSpacingValue;
  readonly horizontalAlignment: 'left' | 'center' | 'right';
  readonly verticalAlignment: 'top' | 'middle' | 'bottom';
}

export const DEFAULT_TEXT_CREATION_DEFAULTS = {
  fontFamily: DEFAULT_FONT_FAMILY,
  fontWeight: DEFAULT_FONT_WEIGHT,
  fontSize: DEFAULT_TEXT_FONT_SIZE,
  lineHeight: { unit: 'auto' },
  letterSpacing: { unit: 'percent', value: 0 },
  horizontalAlignment: 'left',
  verticalAlignment: 'top',
} as const satisfies TextCreationDefaults;

export function canonicalizeTextFontSize(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(MAX_TEXT_FONT_SIZE, Math.max(MIN_TEXT_FONT_SIZE, value));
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
