// Universal literal scanner.
//
// The mapping does not understand any framework or language. It only needs to
// find the CONSTANTS a program is written with — numbers, colours, strings —
// and be able to rewrite one in place. Literal syntax is nearly identical
// across C-family languages (JS/TS/JSX, Swift, Kotlin, Dart, Rust, C/C++, Go,
// Java) and CSS dialects, so one lexer covers them. Comments are skipped so a
// perturbation never lands in dead text. A production version would use
// tree-sitter grammars for exactness; the contract below does not change.

import { packedHex } from './color';

/**
 * `symbol`: one token of a list of symbols written as a string — a utility
 * class (`bg-ink`, `gap-3`), a variant name. Its value is not a quantity but a
 * CHOICE among names the code already knows; it is nudged by taking it away.
 */
export type LiteralKind = 'number' | 'color' | 'string' | 'symbol';

export interface Literal {
  /** Stable within one source revision: file + byte offset. */
  readonly id: string;
  readonly file: string;
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly col: number;
  readonly kind: LiteralKind;
  readonly raw: string;
  /** Numeric value (number), packed 0xRRGGBB (color), or text (string). */
  readonly value: number | string;
  /** The alpha (0-255) a colour spells out; absent when its spelling has none. */
  readonly alpha?: number;
  /** Unit or suffix that followed a number (px, %, f, …). */
  readonly unit: string;
  /** For strings: the quote character. */
  readonly quote?: string;
  /** The line it is on, for its name. */
  readonly context: string;
  /** Where in `context` it starts (past its end on a very long line). */
  readonly contextAt: number;
  /** Which language the literal is written in at its position. */
  readonly region: Region;
}

export type Region = 'js' | 'css' | 'markup';

/** Which language each position of a file is in (a Svelte/Vue/HTML file holds three). */
function regionsOf(file: string, text: string): (pos: number) => Region {
  if (/\.(css|scss)$/.test(file)) return () => 'css';
  if (!/\.(svelte|vue|html?|svg)$/.test(file)) return () => 'js';
  const starts: number[] = [];
  const regions: Region[] = [];
  const inside = { style: false, script: false };
  for (const m of text.matchAll(/<(style|script)|<\/(style|script)>/g)) {
    if (m[1]) inside[m[1] as 'style' | 'script'] = true;
    else inside[m[2] as 'style' | 'script'] = false;
    starts.push(m.index);
    regions.push(inside.style ? 'css' : inside.script ? 'js' : 'markup');
  }
  return (pos) => regions[lastAtOrBefore(starts, pos)] ?? 'markup';
}

/** Index of the last entry of an ascending list that is not after `pos`; -1 when all are. */
function lastAtOrBefore(starts: readonly number[], pos: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (starts[mid]! <= pos) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

const HEX =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_])/y;
const NUM = /(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/y;
const UNIT = /(?:px|rem|em|%|vh|vw|pt|dp|sp|f|deg|ms|s)?/y;

// A string made of measurements ('12px 22px', '100vh') is a list of numbers,
// not text. Each part ends where the next can only begin after a space, so the
// match takes one pass however long the string is.
const MEASURE = '-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:px|rem|em|%|vh|vw|deg|ms|s)?';
const MEASUREMENTS = new RegExp(`^\\s*${MEASURE}(?:\\s+${MEASURE})*\\s*$`);

/** Languages of Android and Flutter: a colour with alpha is `AARRGGBB` there. */
const ALPHA_FIRST = /\.(?:kts?|dart|java)$/;

const colorDigits = (raw: string) =>
  raw.replace(/^(#|0[xX])/, '').replace(/_/g, '');

/** A colour spelling as its packed rgb and the alpha it spells out, if it does. */
function readColor(raw: string, file: string): { rgb: number; alpha?: number } {
  let digits = colorDigits(raw);
  if (digits.length < 6) digits = [...digits].map((d) => d + d).join('');
  if (digits.length === 6) return { rgb: parseInt(digits, 16) };
  const [alpha, rgb] = ALPHA_FIRST.test(file)
    ? [digits.slice(0, 2), digits.slice(2)]
    : [digits.slice(6), digits.slice(0, 6)];
  return { rgb: parseInt(rgb, 16), alpha: parseInt(alpha, 16) };
}

function isIdentChar(c: string | undefined): boolean {
  return c !== undefined && /[A-Za-z0-9_$]/.test(c);
}

/**
 * Crystal's own state next to the code (`.crystal/` — the design, the
 * contract) is not part of the program: nothing it holds decides what the
 * program shows, and probing it would nudge the contract instead of the code.
 */
export function isCrystalState(file: string): boolean {
  return /(^|\/)\.crystal\//.test(file);
}

export function scanLiterals(file: string, text: string): Literal[] {
  if (isCrystalState(file)) return [];
  const out: Literal[] = [];
  const regionOf = regionsOf(file, text);
  const lineStarts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1))
    lineStarts.push(at + 1);
  const push = (
    start: number,
    end: number,
    kind: LiteralKind,
    raw: string,
    value: number | string,
    unit = '',
    quote?: string,
  ) => {
    const line = lastAtOrBefore(lineStarts, start) + 1;
    const lineStart = lineStarts[line - 1]!;
    const lineEnd = (lineStarts[line] ?? text.length + 1) - 1;
    const whole = text.slice(lineStart, lineEnd);
    const color = kind === 'color' ? readColor(raw, file) : undefined;
    out.push({
      id:
        kind === 'symbol' ? `${file}@${start}:${end}~sym` : `${file}@${start}`,
      file,
      start,
      end,
      line,
      col: start - lineStart + 1,
      kind,
      raw,
      value: color?.rgb ?? value,
      ...(color?.alpha === undefined ? {} : { alpha: color.alpha }),
      unit,
      quote,
      context: whole.trim().slice(0, 160),
      contextAt: start - lineStart - (whole.length - whole.trimStart().length),
      region: regionOf(start),
    });
  };

  // In markup (JSX, Svelte, Vue, HTML) copy is written between tags without
  // quotes; it is a literal all the same.
  const markup = /\.(svelte|vue|html?|jsx|tsx)$/.test(file);
  // languages where `/…/` is a pattern
  const script = /\.(?:[cm]?[jt]sx?|svelte|vue)$/.test(file);
  // `//` is no comment in CSS (`url(https://…)`) nor in the text of a document
  const lineComments = (at: number) =>
    file.endsWith('.scss') ? text[at - 1] !== ':' : regionOf(at) === 'js';
  /** For every `${` of a template the scan is inside of: the braces open in it. */
  const holes: number[] = [];
  // languages where three quotes open a block of text
  const textBlocks = /\.(swift|kts?|java|dart)$/.test(file);
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (holes.length && c === '{') holes[holes.length - 1]!++;
    if (holes.length && c === '}' && holes[holes.length - 1]!-- === 0) {
      holes.pop();
      i = templateFrom(i + 1);
      continue;
    }
    if (markup && c === '>') {
      let end = i + 1;
      while (end < n && text[end] !== '<' && text[end] !== '>') end++;
      if (text[end] === '<') {
        const body = text.slice(i + 1, end);
        const lead = body.length - body.trimStart().length;
        const copy = body.trim();
        // prose only: letters, and none of the punctuation code is made of
        if (
          copy &&
          /[A-Za-z]/.test(copy) &&
          !/[;{}()=&|`<>]/.test(copy) &&
          !copy.includes('\n')
        ) {
          push(
            i + 1 + lead,
            i + 1 + lead + copy.length,
            'string',
            copy,
            copy,
            '',
            '',
          );
          // it is prose: an apostrophe in it opens no string, a number is a word
          i = end;
          continue;
        }
      }
      i++;
      continue;
    }
    // comments
    if (c === '/' && next === '/' && lineComments(i)) {
      const e = text.indexOf('\n', i);
      i = e < 0 ? n : e;
      continue;
    }
    if (c === '/' && next === '*') {
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (script && c === '/' && regionOf(i) === 'js') {
      const end = patternEnd(i);
      if (end > 0) {
        i = end;
        continue;
      }
    }
    if (c === '<' && text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i);
      i = e < 0 ? n : e + 3;
      continue;
    }
    // strings
    // a quote right after a word is an apostrophe of prose, unless the word is
    // one of the language (`from'react'`)
    if (
      script &&
      (c === '"' || c === "'") &&
      isIdentChar(text[i - 1]) &&
      !/\b(?:return|typeof|case|in|of|from|import|default|else|await|yield)$/.test(
        text.slice(Math.max(0, i - 8), i),
      )
    ) {
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      if (textBlocks && c !== '`' && text.startsWith(c + c + c, i)) {
        const e = text.indexOf(c + c + c, i + 3);
        i = e < 0 ? n : e + 3;
        continue;
      }
      // only a template and an attribute of markup go on over the end of a line;
      // any other quote that does is an apostrophe in prose
      const oneLine =
        c !== '`' &&
        !(markup && /=\s*$/.test(text.slice(Math.max(0, i - 8), i)));
      let j = i + 1;
      while (j < n && text[j] !== c && !(oneLine && text[j] === '\n')) {
        if (text[j] === '\\') j++;
        else if (c === '`' && text[j] === '$' && text[j + 1] === '{') break; // a hole: this is the head
        j++;
      }
      if (oneLine && text[j] !== c) {
        i++;
        continue;
      }
      const body = text.slice(i + 1, j);
      const hex = /^#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})$/.test(
        body,
      );
      // each number of a list of measurements is its own design value
      const measurements = MEASUREMENTS.test(body);
      if (hex) push(i + 1, j, 'color', body, 0);
      else if (measurements) pushValues(body, i + 1);
      else if (body.length > 0 && !/[\n]/.test(body))
        push(i + 1, j, 'string', body, body, '', c);
      // a string that is a list of symbols: each symbol is its own literal
      if (!hex && !measurements && isSymbolList(body)) {
        for (const m of body.matchAll(/\S+/g)) {
          const at = i + 1 + (m.index ?? 0);
          push(at, at + m[0].length, 'symbol', m[0], m[0], '', c);
        }
      }
      if (text[j] === '$') {
        holes.push(0);
        i = j + 2;
      } else i = j + 1;
      continue;
    }
    // hex colour in CSS / Swift-like contexts
    if (c === '#') {
      HEX.lastIndex = i;
      const m = HEX.exec(text);
      if (m) {
        push(i, i + m[0].length, 'color', m[0], 0);
        i += m[0].length;
        continue;
      }
    }
    // hexadecimal integers: 0xRRGGBB(AA) is how compiled languages spell a colour
    if (
      c === '0' &&
      (next === 'x' || next === 'X') &&
      !isIdentChar(text[i - 1])
    ) {
      const m = /^0[xX]([0-9a-fA-F_]+)/.exec(text.slice(i, i + 20));
      if (m?.[1] && !isIdentChar(text[i + m[0].length])) {
        const digits = m[1].replace(/_/g, '');
        if (digits.length === 6 || digits.length === 8)
          push(i, i + m[0].length, 'color', m[0], 0);
        else push(i, i + m[0].length, 'number', m[0], parseInt(digits, 16));
        i += m[0].length;
        continue;
      }
    }
    // numbers (not part of identifiers)
    if (
      c !== undefined &&
      /[0-9.]/.test(c) &&
      !isIdentChar(text[i - 1]) &&
      text[i - 1] !== '#'
    ) {
      NUM.lastIndex = i;
      const m = NUM.exec(text);
      if (m && m[0] !== '.') {
        UNIT.lastIndex = i + m[0].length;
        const u = UNIT.exec(text)?.[0] ?? '';
        const after = text[i + m[0].length + u.length];
        if (!isIdentChar(after)) {
          push(i, i + m[0].length, 'number', m[0], Number(m[0]), u);
          i += m[0].length + u.length;
          continue;
        }
      }
    }
    // identifiers: skip whole word so digits inside names are not numbers
    if (isIdentChar(c)) {
      while (i < n && isIdentChar(text[i])) i++;
      continue;
    }
    i++;
  }
  return out;

  function pushValues(body: string, from: number) {
    for (const { at, kind, raw, value, unit } of scanValues(body))
      push(from + at, from + at + raw.length, kind, raw, value, unit);
  }

  /** Goes on with a template after one of its holes; answers where the code goes on. */
  function templateFrom(from: number): number {
    let j = from;
    while (j < n && text[j] !== '`' && !text.startsWith('${', j))
      j += text[j] === '\\' ? 2 : 1;
    // a style sheet in a template keeps its sizes and colours
    pushValues(text.slice(from, j), from);
    if (text[j] !== '$') return j + 1;
    holes.push(0);
    return j + 2;
  }

  /** Where a pattern (`/['"]/g`) that starts at `from` ends; 0 when it is a division or a tag. */
  function patternEnd(from: number): number {
    let before = from - 1;
    while (before >= 0 && /\s/.test(text[before]!)) before--;
    const opens =
      before < 0 ||
      /[(,=:[!&|?{;+*%~^]/.test(text[before]!) ||
      text.slice(before - 1, before + 1) === '=>' ||
      /\b(?:return|typeof|case|in|of)$/.test(
        text.slice(Math.max(0, before - 6), before + 1),
      );
    if (!opens) return 0;
    let set = false;
    for (let j = from + 1; j < n && text[j] !== '\n'; j++) {
      if (text[j] === '\\') j++;
      else if (text[j] === '[') set = true;
      else if (text[j] === ']') set = false;
      else if (text[j] === '/' && !set) return j + 1;
    }
    return 0;
  }
}

interface ScannedValue {
  at: number;
  kind: 'color' | 'number';
  raw: string;
  value: number;
  unit: string;
}

/** The sizes and colours in a text: a list of measurements, a style sheet in a template. */
function scanValues(text: string): ScannedValue[] {
  const out: ScannedValue[] = [];
  for (const m of text.matchAll(
    /(?<![\w#.$-])(?:(#[0-9a-fA-F]{3,8})(?![\w-])|(\d+\.\d*|\.\d+|\d+)(px|rem|em|%|vh|vw|deg|ms|s)?(?!\w))/g,
  )) {
    const [, color, number, unit = ''] = m;
    if (number !== undefined)
      out.push({
        at: m.index,
        kind: 'number',
        raw: number,
        value: Number(number),
        unit,
      });
    else if (color && [4, 5, 7, 9].includes(color.length))
      out.push({ at: m.index, kind: 'color', raw: color, value: 0, unit });
  }
  return out;
}

/** Space-separated names, at least one of them compound (`items-center`, `hover:bg-black`). */
function isSymbolList(body: string): boolean {
  const tokens = body.trim().split(/\s+/);
  return (
    tokens.length > 0 &&
    tokens.every((t) => /^!?-?[a-z][a-z0-9:/.[\]%#_()-]*$/i.test(t)) &&
    tokens.some((t) => /[-:]/.test(t))
  );
}

/** Apply literal replacements to one file's text. Edits must not overlap. */
export function rewrite(
  text: string,
  edits: ReadonlyArray<{ start: number; end: number; text: string }>,
): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of sorted)
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/**
 * Zero is the only length written without a unit where a unit is needed: any
 * other number in its place takes one.
 */
export const isBareZero = (l: Pick<Literal, 'kind' | 'raw' | 'unit'>) =>
  l.kind === 'number' && l.unit === '' && Number(l.raw) === 0;

/** Write a number back in the base its literal was written in. */
export function formatNumberLike(v: number, like: string): string {
  if (/^0[xX]/.test(like)) {
    const digits = like.slice(2);
    const upper = digits === digits.toUpperCase() && /[A-F]/.test(digits);
    const h = Math.round(v)
      .toString(16)
      .padStart(digits.replace(/_/g, '').length, '0');
    return like.slice(0, 2) + (upper ? h.toUpperCase() : h);
  }
  return formatNumber(v);
}

export function formatNumber(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return String(Math.round(v * 10000) / 10000);
}

/** Write a colour back in the spelling its literal used: #rrggbb or 0xRRGGBB. */
export function formatHex(rgb: number, like: string): string {
  const h = rgb.toString(16).padStart(6, '0');
  const digits = like.replace(/^(#|0[xX])/, '');
  const upper = digits === digits.toUpperCase() && /[A-F]/.test(digits);
  const prefix = /^0[xX]/.test(like) ? like.slice(0, 2) : '#';
  return prefix + (upper ? h.toUpperCase() : h);
}

/** The colour a literal stands for, alpha included, in canonical hex. */
export function colorHex(l: Pick<Literal, 'value' | 'alpha'>): string {
  return packedHex(l.value as number, l.alpha);
}

/**
 * A canonical colour in the spelling of a literal: its prefix, its case, where
 * its language puts the alpha. Null when that spelling cannot hold it: a number
 * without an alpha (`0x5B3DF5`) is read by code that expects none.
 */
export function formatColor(
  color: string,
  like: Pick<Literal, 'raw' | 'file'>,
): string | null {
  const rgb = formatHex(parseInt(color.slice(1, 7), 16), like.raw);
  const digits = colorDigits(like.raw);
  const spellsAlpha = digits.length === 8 || digits.length === 4;
  const alpha = color.slice(7) || (spellsAlpha ? 'ff' : '');
  if (!alpha) return rgb;
  const prefix = /^(#|0[xX])/.exec(rgb)![0];
  if (!spellsAlpha && prefix !== '#') return null;
  const channels = rgb.slice(prefix.length);
  const cased =
    digits === digits.toUpperCase() && /[A-F]/.test(digits)
      ? alpha.toUpperCase()
      : alpha;
  return (
    prefix + (ALPHA_FIRST.test(like.file) ? cased + channels : channels + cased)
  );
}
