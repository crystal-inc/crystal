/**
 * Lexical pieces shared by the CSS value codecs: list splitting that respects
 * parentheses and quotes, CSS numbers with units, and the number printing the
 * codecs emit. Nothing here throws: malformed input yields `undefined` and the
 * caller turns that into a diagnostic.
 */

function splitTopLevel(value: string, isSeparator: (c: string) => boolean) {
  const result: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && isSeparator(c)) {
      result.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  result.push(value.slice(start).trim());
  return result;
}

/**
 * Splits a CSS list at top-level commas. Empty items are kept (as `''`) so a
 * stray comma is reported, not silently dropped.
 */
export function splitCssList(value: string): string[] {
  return splitTopLevel(value, (c) => c === ',');
}

/** Splits a CSS value into top-level whitespace-separated words. */
export function splitCssWords(value: string): string[] {
  return splitTopLevel(value, (c) => /\s/.test(c)).filter(Boolean);
}

/** `name(inner)` → `{ name, inner }`, lower-cased name; undefined otherwise. */
export function cssFunction(
  word: string,
): { name: string; inner: string } | undefined {
  const match = /^([a-zA-Z-]+)\(([\s\S]*)\)$/.exec(word.trim());
  if (!match) return undefined;
  return { name: match[1]!.toLowerCase(), inner: match[2]! };
}

const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:e([+-]?\d+))?([a-z%]*)$/i;

/**
 * A CSS dimension: finite number plus its (lower-cased) unit, `''` when
 * unitless. `fraction` is the number divided by 100, computed on the decimal
 * text (`7.01` → `7.01e-2`) so it is the double nearest the written decimal,
 * the same one `0.0701` reads as: a percentage and the fraction it names
 * reach the same model value.
 */
export function cssDimension(
  word: string,
): { value: number; unit: string; fraction: number } | undefined {
  const match = NUMBER.exec(word.trim());
  if (!match) return undefined;
  const mantissa = match[1]!;
  const exponent = Number(match[2] ?? 0);
  const value = Number(`${mantissa}e${exponent}`);
  if (!Number.isFinite(value)) return undefined;
  const fraction = Number(`${mantissa}e${exponent - 2}`);
  return { value, unit: match[3]!.toLowerCase(), fraction };
}

/** A percentage as a fraction (`25%` → 0.25). Bare `0` counts. */
export function cssPercent(word: string): number | undefined {
  const d = cssDimension(word);
  if (!d) return undefined;
  if (d.unit === '%') return d.fraction;
  if (d.unit === '' && d.value === 0) return 0;
  return undefined;
}

/** A length in px. Unitless numbers are px, as in the `.crystal` dialect. */
export function cssPx(word: string): number | undefined {
  const d = cssDimension(word);
  if (!d) return undefined;
  return d.unit === 'px' || d.unit === '' ? d.value : undefined;
}

const ANGLE_UNITS: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};

/** A CSS angle in degrees. Bare `0` counts; other unitless numbers do not. */
export function cssAngle(word: string): number | undefined {
  const d = cssDimension(word);
  if (!d) return undefined;
  if (d.unit === '' && d.value === 0) return 0;
  const factor = ANGLE_UNITS[d.unit];
  return factor === undefined ? undefined : d.value * factor;
}

/**
 * `value` in [0, modulus), with `-0` folded to 0. A value already in range
 * comes back unchanged (no float noise from adding the modulus).
 */
export function wrap(value: number, modulus: number): number {
  let r = value % modulus;
  if (r < 0) r += modulus;
  return r === 0 || r === modulus ? 0 : r;
}

/** Shortest decimal form with at most `decimals` places: `12.5`, `0`, `-3`. */
export function formatCssNumber(value: number, decimals = 4): string {
  const n = Number(value.toFixed(decimals));
  return String(n === 0 ? 0 : n);
}

/** A fraction printed as a percentage (`0.125` → `12.5%`). */
export function formatCssPercent(fraction: number): string {
  return `${formatCssNumber(fraction * 100, 2)}%`;
}

/** A px length; zero prints bare, as CSS writes it. */
export function formatCssPx(value: number, decimals = 4): string {
  const text = formatCssNumber(value, decimals);
  return text === '0' ? '0' : `${text}px`;
}
