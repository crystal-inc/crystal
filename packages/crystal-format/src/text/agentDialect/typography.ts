import { asPureReference } from '@repo/engine/tokens';
import { canonicalNumber } from '../../model/numbers';
import type { CrystalAttrValue } from '../../model/types';

/**
 * Typography values of the agent dialect. A number means what the same number means in
 * the inspector's typography fields (`parseLineHeight` / `parseLetterSpacing`): line height
 * in px or `%` of the font size, letter spacing in px or `%` of the font size. The dialect
 * adds the CSS spellings of those values: units on a string (`"64px"`, `"140%"`, `"-0.02em"`),
 * the `font` shorthand and the CSS keywords of `case` / `decoration`.
 */

/** A value the dialect cannot read, with what it accepts and what it found. */
export interface TypographyValueError {
  readonly error: string;
  readonly expected: string;
  readonly got: string;
}

export type TypographyRead<T> = { readonly value: T } | TypographyValueError;

export const LINE_HEIGHT_EXPECTED = '"<n>%", "<n>px", "<n>em" or "auto"';
export const LETTER_SPACING_EXPECTED = '"<n>%", "<n>px" or "<n>em"';
export const FONT_SIZE_EXPECTED = '{<n>} or "<n>px"';
export const FONT_WEIGHT_EXPECTED = '{<n>} (1 to 1000), "bold" or "normal"';
export const FONT_EXPECTED =
  '"[italic] [<weight>] <size>[/<line-height>] <family>"';

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function isReference(text: string): boolean {
  return text.startsWith('{') && asPureReference(text) !== null;
}

/** `text` as `<number><unit>`, `unit` lowercased ('' when it has none), or `null`. */
function dimension(text: string): { n: number; unit: string } | null {
  const match = /^(.*?)(px|em|%)?$/i.exec(text.trim());
  if (!match || !NUMBER.test(match[1]!)) return null;
  const n = Number(match[1]);
  return Number.isFinite(n)
    ? { n, unit: (match[2] ?? '').toLowerCase() }
    : null;
}

/** `n` as the model stores it, or `null` when it has no finite stored value. */
function stored(n: number): number | null {
  if (!Number.isFinite(n)) return null;
  const value = canonicalNumber(n);
  return Number.isFinite(value) ? value : null;
}

function refused<T>(
  attr: string,
  expected: string,
  got: string,
): TypographyRead<T> {
  return {
    error: `${attr}: expected ${expected}; got "${got}"`,
    expected,
    got,
  };
}

/**
 * `lineHeight`: `"140%"` and `"64px"` as the inspector stores them, `"1.4em"` as 140%,
 * `"auto"` (CSS `normal` too). A unitless number is refused: CSS reads it as a multiplier
 * and the inspector as px, so either reading would surprise one writer.
 */
export function readLineHeight(text: string): TypographyRead<CrystalAttrValue> {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === 'auto' || trimmed === 'normal')
    return { value: { unit: 'auto' } };
  const d = dimension(trimmed);
  if (d !== null && d.unit === '' && d.n >= 0) {
    const read = refused<CrystalAttrValue>(
      'lineHeight',
      LINE_HEIGHT_EXPECTED,
      text,
    ) as TypographyValueError;
    const percent = stored(d.n * 100);
    return {
      ...read,
      error: `${read.error} (a bare number has no unit: "${percent ?? d.n * 100}%" is ${d.n}× the font size, "${d.n}px" is ${d.n} pixels)`,
    };
  }
  if (d === null || d.n < 0)
    return refused('lineHeight', LINE_HEIGHT_EXPECTED, text);
  const value = stored(d.unit === 'em' ? d.n * 100 : d.n);
  if (value === null) return refused('lineHeight', LINE_HEIGHT_EXPECTED, text);
  return {
    value: { unit: d.unit === 'px' ? 'px' : 'percent', value },
  };
}

/** `letterSpacing`: `"-2%"` and `"1px"` as the inspector stores them, `"-0.02em"` as -2%; a unitless number is px, as in the inspector. */
export function readLetterSpacing(
  text: string,
): TypographyRead<CrystalAttrValue> {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === 'normal') return { value: { unit: 'px', value: 0 } };
  const d = dimension(trimmed);
  const value = d === null ? null : stored(d.unit === 'em' ? d.n * 100 : d.n);
  if (d === null || value === null)
    return refused('letterSpacing', LETTER_SPACING_EXPECTED, text);
  return {
    value: {
      unit: d.unit === 'px' || d.unit === '' ? 'px' : 'percent',
      value,
    },
  };
}

/** `size`: px, written bare or with `px`. Relative units need a context the text does not state. */
export function readFontSize(text: string): TypographyRead<CrystalAttrValue> {
  const d = dimension(text);
  const value = d === null ? null : stored(d.n);
  if (
    d === null ||
    value === null ||
    (d.unit !== 'px' && d.unit !== '') ||
    d.n <= 0
  )
    return refused('size', FONT_SIZE_EXPECTED, text);
  return { value };
}

/** `weight`: a number from 1 to 1000, `bold` (700) or `normal` (400). */
export function readFontWeight(text: string): TypographyRead<CrystalAttrValue> {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === 'bold') return { value: 700 };
  if (trimmed === 'normal') return { value: 400 };
  const n = NUMBER.test(trimmed) ? Number(trimmed) : NaN;
  if (!(n >= 1 && n <= 1000))
    return refused('weight', FONT_WEIGHT_EXPECTED, text);
  return { value: canonicalNumber(n) };
}

const CASE_ALIASES: Readonly<Record<string, string>> = {
  uppercase: 'upper',
  lowercase: 'lower',
  capitalize: 'title',
};
const DECORATION_ALIASES: Readonly<Record<string, string>> = {
  'line-through': 'strike',
  'underline line-through': 'underline-strike',
  'line-through underline': 'underline-strike',
};

/** CSS `text-transform` / `text-decoration` words as the Crystal value they mean; any other value is unchanged. */
export function textKeyword(
  attr: 'case' | 'decoration',
  value: string,
): string {
  const key = value.trim().toLowerCase().replace(/\s+/g, ' ');
  const aliases = attr === 'case' ? CASE_ALIASES : DECORATION_ALIASES;
  return Object.hasOwn(aliases, key) ? aliases[key]! : value;
}

/**
 * The agent spelling of a span or Text typography value, read to its v1 value. `undefined`
 * when the attribute has no dialect spelling or `value` is already a v1 value (a number,
 * JSON, a Token reference).
 */
export function readTypographyValue(
  attr: string,
  value: CrystalAttrValue,
): TypographyRead<CrystalAttrValue> | undefined {
  if (typeof value !== 'string' || isReference(value.trim())) return undefined;
  switch (attr) {
    case 'lineHeight':
      return readLineHeight(value);
    case 'letterSpacing':
      return readLetterSpacing(value);
    case 'size':
      return readFontSize(value);
    case 'weight':
      return readFontWeight(value);
    case 'case':
    case 'decoration':
      return { value: textKeyword(attr, value) };
    default:
      return undefined;
  }
}

function plainNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** The agent spelling of a stored `lineHeight`, or `null` when it has none. */
function record(
  value: CrystalAttrValue,
): Readonly<Record<string, CrystalAttrValue>> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, CrystalAttrValue>>)
    : null;
}

export function printLineHeight(stored: CrystalAttrValue): string | null {
  const value = record(stored);
  if (value === null) return null;
  const keys = Object.keys(value);
  if (value.unit === 'auto') return keys.length === 1 ? 'auto' : null;
  if (keys.length !== 2 || !plainNumber(value.value) || value.value < 0)
    return null;
  if (value.unit === 'px') return `${value.value}px`;
  if (value.unit === 'percent') return `${value.value}%`;
  return null;
}

/** The agent spelling of a stored `letterSpacing`, or `null` when it has none. */
export function printLetterSpacing(stored: CrystalAttrValue): string | null {
  const value = record(stored);
  if (value === null) return null;
  if (Object.keys(value).length !== 2 || !plainNumber(value.value)) return null;
  if (value.unit === 'px') return `${value.value}px`;
  if (value.unit === 'percent') return `${value.value}%`;
  return null;
}

// ── the `font` shorthand ──────────────────────────────────────

/** The parts a `font` shorthand states, each as written. */
export interface FontParts {
  readonly style?: string;
  readonly weight?: string;
  readonly size: string;
  readonly lineHeight?: string;
  readonly family: string;
}

const STYLE_WORDS = new Set(['italic', 'oblique']);

/** A bare number (no unit), as a CSS `font` weight or an unstated line-height unit. */
export function isUnitlessNumber(text: string): boolean {
  return NUMBER.test(text.trim());
}

/** A word that reads as a `font` size, ignoring a `/<line-height>` it carries. */
function sizeLike(word: string): boolean {
  const head = word.split('/')[0]!;
  return head !== '' && (dimension(head) !== null || isReference(head));
}

/** A word that reads as a `font` weight: `bold`, a bare number or a Token reference. */
function weightLike(word: string): boolean {
  return (
    word.toLowerCase() === 'bold' || NUMBER.test(word) || isReference(word)
  );
}

/**
 * Splits CSS `font`: `[<style> || <weight>] <size>[/<line-height>] <family>`, the style
 * (`italic`, `oblique`) and the weight (`bold`, a number, a reference) in either order and
 * `normal` standing for either. The family is the rest of the value, as written (multi-word
 * names need no quotes; a fully quoted one loses its quotes), so a family may hold digits,
 * keywords or a `/`. A number is a weight only when a size and a family follow it. Values
 * stay text: each part is read by the attribute it stands for.
 */
export function splitFont(value: string): TypographyRead<FontParts> {
  const fail = (): TypographyRead<FontParts> =>
    refused('font', FONT_EXPECTED, value);
  const words: { text: string; start: number }[] = [];
  for (const match of value.matchAll(/\S+/g))
    words.push({ text: match[0], start: match.index });
  const styleWord = (word: string | undefined): boolean =>
    word !== undefined &&
    (STYLE_WORDS.has(word.toLowerCase()) || word.toLowerCase() === 'normal');
  // A number or reference is the weight when a size and then a family follow (style words between).
  const weightAhead = (at: number): boolean => {
    let next = at + 1;
    while (styleWord(words[next]?.text)) next += 1;
    return (
      words[next] !== undefined &&
      sizeLike(words[next]!.text) &&
      next + 1 < words.length
    );
  };
  let style: string | undefined;
  let weight: string | undefined;
  let index = 0;
  for (; index < words.length; index += 1) {
    const text = words[index]!.text;
    const lower = text.toLowerCase();
    if (STYLE_WORDS.has(lower) && style === undefined) style = lower;
    else if (STYLE_WORDS.has(lower) && style === 'normal' && !weight) {
      // A `normal` before the style was the weight's.
      weight = 'normal';
      style = lower;
    } else if (lower === 'normal' && style === undefined) style = 'normal';
    else if (lower === 'normal' && weight === undefined) weight = text;
    else if (
      weight === undefined &&
      weightLike(text) &&
      (lower === 'bold' || weightAhead(index))
    )
      weight = text;
    else break;
  }
  const sizeWord = words[index]?.text;
  if (sizeWord === undefined || !sizeLike(sizeWord)) return fail();
  let familyAt = index + 1;
  // `<size>/<lh>`, `<size>/ <lh>`, `<size> /<lh>` and `<size> / <lh>` are all one line height.
  let size = sizeWord;
  let lineHeight: string | undefined;
  const slash = sizeWord.indexOf('/');
  const takeNext = (): string | undefined => words[familyAt++]?.text;
  if (slash !== -1) {
    size = sizeWord.slice(0, slash);
    lineHeight = sizeWord.slice(slash + 1);
    if (lineHeight === '') lineHeight = takeNext();
  } else if (words[familyAt]?.text.startsWith('/')) {
    lineHeight = takeNext()!.slice(1);
    if (lineHeight === '') lineHeight = takeNext();
  }
  if (
    (slash !== -1 || lineHeight !== undefined) &&
    (lineHeight === undefined || lineHeight === '' || lineHeight.includes('/'))
  )
    return fail();
  if (words[familyAt] === undefined) return fail();
  let family = value.slice(words[familyAt]!.start).trim();
  const quoted = /^(["'])(.*)\1$/.exec(family);
  if (quoted) family = quoted[2]!;
  if (family === '') return fail();
  return {
    value: {
      ...(style === undefined ? {} : { style }),
      ...(weight === undefined ? {} : { weight }),
      size,
      ...(lineHeight === undefined ? {} : { lineHeight }),
      family,
    },
  };
}

/** CSS `font` from its parts, or `null` when splitting it would not give the same parts back. */
export function joinFont(parts: FontParts): string | null {
  const head = [parts.style, parts.weight].filter(
    (part): part is string => part !== undefined,
  );
  const size =
    parts.lineHeight === undefined
      ? parts.size
      : `${parts.size}/${parts.lineHeight}`;
  const text = [...head, size, parts.family].join(' ');
  const back = splitFont(text);
  if (!('value' in back)) return null;
  const same =
    back.value.style === parts.style &&
    back.value.weight === parts.weight &&
    back.value.size === parts.size &&
    back.value.lineHeight === parts.lineHeight &&
    back.value.family === parts.family;
  return same ? text : null;
}

/**
 * `font` on a span or Text as the attributes it stands for (`style`, `weight`, `size`,
 * `lineHeight`, `family`), each still in its written spelling. An attribute written beside
 * `font` that the shorthand also states is a conflict.
 */
export function expandFontAttr(
  attrs: Readonly<Record<string, CrystalAttrValue>>,
): { attrs: Record<string, CrystalAttrValue>; errors: TypographyValueError[] } {
  const font = attrs.font;
  if (font === undefined) return { attrs: { ...attrs }, errors: [] };
  const { font: _font, ...rest } = attrs;
  if (typeof font !== 'string')
    return {
      attrs: rest,
      errors: [
        refused<FontParts>(
          'font',
          FONT_EXPECTED,
          JSON.stringify(font),
        ) as TypographyValueError,
      ],
    };
  const split = splitFont(font);
  if (!('value' in split)) return { attrs: rest, errors: [split] };
  const errors: TypographyValueError[] = [];
  const out: Record<string, CrystalAttrValue> = { ...rest };
  for (const [attr, part] of Object.entries(split.value) as [
    keyof FontParts,
    string,
  ][]) {
    if (attr === 'style' && part === 'normal') continue;
    if (attr === 'weight' && part.toLowerCase() === 'normal') continue;
    const value =
      attr === 'style'
        ? 'italic'
        : attr === 'lineHeight' && part === 'normal'
          ? 'auto'
          : part;
    if (rest[attr] !== undefined) {
      errors.push({
        error: `font: conflicts with ${attr}`,
        expected: `one of font and ${attr}`,
        got: font,
      });
      continue;
    }
    out[attr] = value;
  }
  return { attrs: out, errors };
}

// ── typography on a Text ──────────────────────────────────────

/**
 * The typography a Text may state as literals in the agent dialect, for all its runs.
 * `style` arrives only from `font` (`italic`); the view never lifts it.
 */
export const TEXT_LITERAL_ATTRS: readonly string[] = [
  'size',
  'family',
  'weight',
  'lineHeight',
  'letterSpacing',
  'style',
];

/** Mark-backed fields a Text binds to Tokens through `text:<field>` sources. */
const TEXT_REFERENCE_ATTRS: readonly string[] = [
  'size',
  'family',
  'weight',
  'lineHeight',
  'letterSpacing',
  'case',
  'decoration',
];

/**
 * The refusal for literal typography on a Text that has no run to carry it: a self-closing
 * `<Text … />` or empty content. Dropping the literals would be silent, and applying them to
 * the source's runs would leave every run that already states the mark unchanged.
 */
export function textLiteralsWithoutRuns(
  literals: Readonly<Record<string, CrystalAttrValue>>,
): TypographyValueError & { readonly attr: string } {
  const attrs = Object.keys(literals);
  return {
    attr: attrs[0]!,
    error: `${attrs.join(', ')}: a Text's typography goes to its text runs, and this Text has none; write the text inside <Text>…</Text>, or the typography on a <span>`,
    expected: '<Text …>text</Text>',
    got: attrs.join(', '),
  };
}

/**
 * A Text tag's attributes in the agent dialect: `font` expanded, and the literal typography
 * (`TEXT_LITERAL_ATTRS` that are no Token reference) taken out as `literals` for the runs.
 *
 * A Text whose typography is token-bound (`typography`, a field reference, a `text:` bind
 * target) keeps its literals among `attrs`, where `parse` decides them as v1 does: beside a
 * Text style each takes over that one property (`typographyOverrides.ts`), beside a
 * single-field reference it is refused.
 */
export function splitTextTypography(
  written: Readonly<Record<string, CrystalAttrValue>>,
): {
  attrs: Record<string, CrystalAttrValue>;
  literals: Record<string, CrystalAttrValue>;
  errors: (TypographyValueError & { readonly attr: string })[];
} {
  const expanded = expandFontAttr(written);
  const attrs = expanded.attrs;
  const errors = expanded.errors.map((error) => ({ ...error, attr: 'font' }));
  const literals: Record<string, CrystalAttrValue> = {};
  const reference = (value: CrystalAttrValue | undefined): boolean =>
    typeof value === 'string' && isReference(value.trim());
  const bind = attrs.bind;
  const bound =
    attrs.typography !== undefined ||
    TEXT_REFERENCE_ATTRS.some((attr) => reference(attrs[attr])) ||
    (bind !== null &&
      typeof bind === 'object' &&
      !Array.isArray(bind) &&
      Object.keys(bind).some((key) => key.startsWith('text:')));
  if (bound) return { attrs, literals, errors };
  for (const attr of TEXT_LITERAL_ATTRS) {
    const value = attrs[attr];
    if (value === undefined || reference(value)) continue;
    delete attrs[attr];
    const read = readTypographyValue(attr, value);
    if (read === undefined) literals[attr] = value;
    else if ('value' in read) literals[attr] = read.value;
    else errors.push({ ...read, attr });
  }
  return { attrs, literals, errors };
}
