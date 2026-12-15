import { DEFAULT_FONT_WEIGHT } from './fontDefaults';

/**
 * Weight names as fonts, CSS and design tools spell them, compacted (lower
 * case, no spaces, `_` or `-`). Longest first, so a substring search reads
 * "extrabold" before it can see "bold".
 */
const WEIGHT_NAMES: ReadonlyArray<readonly [string, number]> = [
  ['extralight', 200],
  ['ultralight', 200],
  ['extrabold', 800],
  ['ultrabold', 800],
  ['semibold', 600],
  ['demibold', 600],
  ['hairline', 100],
  ['regular', 400],
  ['normal', 400],
  ['medium', 500],
  ['light', 300],
  ['black', 900],
  ['heavy', 900],
  ['thin', 100],
  ['book', 400],
  ['bold', 700],
];

const WEIGHT_BY_NAME = new Map(WEIGHT_NAMES);

function compact(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/**
 * A font weight written as a name ("Semi Bold", "extra-bold") or a number
 * ("600"), or `null` when it is neither.
 */
export function parseFontWeightName(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) return numeric;
  return WEIGHT_BY_NAME.get(compact(trimmed)) ?? null;
}

export interface FontStyleName {
  readonly weight: number;
  readonly italic: boolean;
}

/**
 * A font style name as font hosts spell it ("Semi Bold Italic", "ExtraBold",
 * "Bold Condensed Oblique") read as a weight and a slant. A weight word
 * embedded among width or optical words still counts; a name with no weight
 * word reads as the default weight.
 */
export function parseFontStyleName(style: string): FontStyleName {
  const lower = style.toLowerCase();
  const italic = /italic|oblique/.test(lower);
  const rest = lower.replace(/italic|oblique/g, '');
  const name = compact(rest);
  const weight =
    parseFontWeightName(rest) ??
    WEIGHT_NAMES.find(([weightName]) => name.includes(weightName))?.[1] ??
    DEFAULT_FONT_WEIGHT;
  return { weight, italic };
}
