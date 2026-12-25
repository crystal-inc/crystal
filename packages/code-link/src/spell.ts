// Writing a value into the place of a literal.
//
// A design value reaches a source file only in a spelling that means exactly
// that value where the literal stands. Text is escaped the way its place
// reads it (a string, a template, a JSX attribute, markup), and code is read
// again with the new value in it before the spelling is answered. A value the
// place cannot hold has no spelling: null, and nothing is written.

import { cssHex } from './color';
import type { Relation } from './derive';
import {
  colorHex,
  formatColor,
  formatNumber,
  formatNumberLike,
  isBareZero,
  rewrite,
  type Literal,
} from './literals';
import { codeSites, hasSites, type Site, type SiteIndex } from './sites';

type Value = string | number;

/** A plain size: a number, or its spelling in pixels. */
function numberOf(value: Value): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const digits = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))(?:px)?\s*$/.exec(value)?.[1];
  return digits === undefined ? null : Number(digits);
}

/**
 * What a literal has to hold for the design to come out: a colour in the
 * literal's spelling, a number, or the text itself. Null when no value of the
 * literal gives it (a token reference, a colour with alpha in a plain number).
 */
export function literalValue(
  l: Pick<Literal, 'kind' | 'raw' | 'file'>,
  relation: Relation,
  design: Value,
): Value | null {
  if (l.kind === 'color') {
    const color = cssHex(design);
    return color && formatColor(color, l);
  }
  if (l.kind !== 'number') return String(design);
  const wanted = numberOf(design);
  if (wanted === null) return null;
  const value =
    relation.kind === 'equals'
      ? wanted
      : (wanted - relation.offset) / relation.coefficient;
  return Number.isFinite(value) ? value : null;
}

/** Whether the literal still is why the code shows `shown`. */
export function explains(
  l: Literal,
  relation: Relation,
  shown: Value | undefined,
  sites: SiteIndex,
): boolean {
  if (shown === undefined) return false;
  if (l.kind === 'color') return colorHex(l) === cssHex(shown);
  if (l.kind === 'number') {
    const value = l.value as number;
    const gives =
      relation.kind === 'equals'
        ? value
        : relation.offset + relation.coefficient * value;
    return Math.abs(gives - (numberOf(shown) ?? NaN)) < 0.05;
  }
  const text = (hasSites(l) && sites.of(l)?.value) || l.value;
  return String(text).trim() === String(shown).trim();
}

function spellNumber(
  l: Literal,
  value: number,
  site: Site | null,
): string | null {
  // nothing the design binds is negative, and a sign can join one before it
  if (value < 0 || value > 1e9) return null;
  if (isBareZero(l) && value !== 0 && isStyleText(l, site))
    return `${formatNumber(value)}px`;
  const written = Number.isInteger(value)
    ? formatNumberLike(value, l.raw)
    : formatNumber(value);
  const whole = !written.includes('.');
  // `14.dp`: the dot belongs to the call after the number
  if (l.raw.endsWith('.'))
    return whole || !readsAsWeb(l) ? `${written}.` : written;
  if (readsAsWeb(l)) return written;
  // compiled languages tell 14 from 14.0
  if (l.raw.includes('.')) return whole ? `${written}.0` : written;
  return whole || l.unit === 'f' ? written : null;
}

/** Whether a number is read as CSS: in a style sheet, or in a string (`padding: '0 8px'`). */
const isStyleText = (l: Literal, site: Site | null) =>
  l.region === 'css' || site?.form === 'string' || site?.form === 'template';

const readsAsWeb = (l: Literal) => l.region !== 'js' || hasSites(l);

const CONTROL = /\p{Cc}/u;

const inMarkup = (text: string) =>
  text.replace(
    /[&<>{}@]/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ??
      `&#${c.charCodeAt(0)};`,
  );

function inCssString(text: string, quote: string): string {
  return text
    .replace(/[\\"']/g, (c) => (c === '\\' || c === quote ? `\\${c}` : c))
    .replace(/[\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);
}

function inCode(text: string, l: Literal, site: Site): string | null {
  if (site.form === 'jsx-text')
    return CONTROL.test(text) ? null : inMarkup(text);
  if (site.form === 'jsx-attribute')
    return CONTROL.test(text)
      ? null
      : text
          .replaceAll('&', '&amp;')
          .replaceAll(l.quote!, `&#${l.quote!.charCodeAt(0)};`);
  let out = JSON.stringify(text)
    .slice(1, -1)
    .replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
  if (l.quote !== '"') out = out.replaceAll('\\"', '"');
  if (l.quote === "'") out = out.replaceAll("'", "\\'");
  if (l.quote === '`')
    out = out.replaceAll('`', '\\`').replaceAll('${', '\\${');
  // a script inside a document ends at the first `</script`, string or not
  return /\.(?:svelte|vue|html?)$/.test(l.file)
    ? out.replaceAll('<', '\\x3c')
    : out;
}

function spellText(l: Literal, text: string, site: Site | null): string | null {
  // without its text the constant could not be found again
  if (!text.trim()) return null;
  if (site) return inCode(text, l, site);
  if (l.region === 'css') {
    if (text.includes('\0') || (text.includes('<') && !/css$/.test(l.file)))
      return null;
    return inCssString(text, l.quote ?? '"');
  }
  if (CONTROL.test(text)) return null;
  if (l.region === 'markup' && l.quote === '') return inMarkup(text);
  // an attribute can hold an expression, and a language without a grammar here
  // has its own escapes and holes: only text that means nothing to any of them
  return /["'`\\$<>&{}%]/.test(text) ? null : text;
}

/** The source text that makes `l` hold `value`, or null when none surely does. */
export function spell(
  l: Literal,
  value: Value,
  text: string,
  sites: SiteIndex,
): string | null {
  const site = hasSites(l) ? sites.of(l) : null;
  if (hasSites(l) && !site) return null;
  const spelled =
    typeof value === 'number'
      ? spellNumber(l, value, site)
      : l.kind === 'color'
        ? value
        : spellText(l, value, site);
  if (spelled === null || !site) return spelled;
  // read the code again: the same place has to hold the new value
  const after = codeSites(
    l.file,
    rewrite(text, [{ start: l.start, end: l.end, text: spelled }]),
  )({ start: l.start, end: l.start + spelled.length });
  const kept =
    after?.form === site.form &&
    after.start === site.start &&
    after.end === site.end + spelled.length - l.raw.length;
  if (!kept) return null;
  return l.kind !== 'string' ||
    String(after.value).trim() === String(value).trim()
    ? spelled
    : null;
}
