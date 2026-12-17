// Universal literal scanner.
//
// The mapping does not understand any framework or language. It only needs to
// find the CONSTANTS a program is written with — numbers, colours, strings —
// and be able to rewrite one in place. Literal syntax is nearly identical
// across C-family languages (JS/TS/JSX, Swift, Kotlin, Dart, Rust, C/C++, Go,
// Java) and CSS dialects, so one lexer covers them. Comments are skipped so a
// perturbation never lands in dead text. A production version would use
// tree-sitter grammars for exactness; the contract below does not change.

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
  /** Unit or suffix that followed a number (px, %, f, …). */
  readonly unit: string;
  /** For strings: the quote character. */
  readonly quote?: string;
  /** Source text around the literal, for humans and agents. */
  readonly context: string;
  /** Which language the literal is written in at its position. */
  readonly region: Region;
}

export type Region = 'js' | 'css' | 'markup';

/** Which language a position of a file is in (a Svelte/Vue/HTML file holds three). */
export function regionAt(file: string, text: string, pos: number): Region {
  if (/\.(css|scss)$/.test(file)) return 'css';
  if (/\.(svelte|vue|html?)$/.test(file)) {
    const open = (tag: string) => text.lastIndexOf(`<${tag}`, pos);
    const close = (tag: string) => text.lastIndexOf(`</${tag}>`, pos);
    if (open('style') > close('style')) return 'css';
    if (open('script') > close('script')) return 'js';
    return 'markup';
  }
  return 'js';
}

const HEX =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_])/y;
const NUM = /(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/y;
const UNIT = /(?:px|rem|em|%|vh|vw|pt|dp|sp|f|deg|ms|s)?/y;

function lineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return { line, col: offset - last };
}

function contextOf(text: string, start: number, end: number): string {
  const ls = text.lastIndexOf('\n', start - 1) + 1;
  let le = text.indexOf('\n', end);
  if (le < 0) le = text.length;
  return text.slice(ls, le).trim().slice(0, 160);
}

function expandHex(h: string): number {
  let s = h.slice(1);
  if (s.length === 3)
    s = s
      .split('')
      .map((c) => c + c)
      .join('');
  return parseInt(s.slice(0, 6), 16);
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
  const push = (
    start: number,
    end: number,
    kind: LiteralKind,
    raw: string,
    value: number | string,
    unit = '',
    quote?: string,
  ) => {
    const { line, col } = lineCol(text, start);
    out.push({
      id:
        kind === 'symbol' ? `${file}@${start}:${end}~sym` : `${file}@${start}`,
      file,
      start,
      end,
      line,
      col,
      kind,
      raw,
      value,
      unit,
      quote,
      context: contextOf(text, start, end),
      region: regionAt(file, text, start),
    });
  };

  // In markup (JSX, Svelte, Vue, HTML) copy is written between tags without
  // quotes; it is a literal all the same.
  const markup = /\.(svelte|vue|html?|jsx|tsx)$/.test(file);
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (markup && c === '>') {
      const end = text.indexOf('<', i + 1);
      if (end > i) {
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
        }
      }
      i++;
      continue;
    }
    // comments
    if (c === '/' && next === '/') {
      const e = text.indexOf('\n', i);
      i = e < 0 ? n : e;
      continue;
    }
    if (c === '/' && next === '*') {
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === '<' && text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i);
      i = e < 0 ? n : e + 3;
      continue;
    }
    // strings
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && text[j] !== c) {
        if (text[j] === '\\') j++;
        if (c === '`' && text[j] === '$' && text[j + 1] === '{') break; // template with holes: treat head only
        j++;
      }
      const body = text.slice(i + 1, j);
      const hex = /^#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(
        body,
      );
      // A string made of measurements ('12px 22px', '100vh') is a list of
      // numbers, not text: each number is its own design value.
      const measurements =
        /^\s*(?:-?(?:\d+\.\d*|\.\d+|\d+)(?:px|rem|em|%|vh|vw|deg|ms|s)?\s*)+$/.test(
          body,
        );
      if (hex) push(i + 1, j, 'color', body, expandHex(body));
      else if (measurements) scanNumbersIn(body, i + 1);
      else if (body.length > 0 && !/[\n]/.test(body))
        push(i + 1, j, 'string', body, body, '', c);
      // a string that is a list of symbols: each symbol is its own literal
      if (!hex && !measurements && isSymbolList(body)) {
        for (const m of body.matchAll(/\S+/g)) {
          const at = i + 1 + (m.index ?? 0);
          push(at, at + m[0].length, 'symbol', m[0], m[0], '', c);
        }
      }
      i = j + 1;
      continue;
    }
    // hex colour in CSS / Swift-like contexts
    if (c === '#') {
      HEX.lastIndex = i;
      const m = HEX.exec(text);
      if (m) {
        push(i, i + m[0].length, 'color', m[0], expandHex(m[0]));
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
          push(
            i,
            i + m[0].length,
            'color',
            m[0],
            parseInt(digits.slice(0, 6), 16),
          );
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

  function scanNumbersIn(body: string, base: number) {
    const re =
      /(?<![A-Za-z0-9_#.-])(\d+\.\d*|\.\d+|\d+)(px|rem|em|%|vh|vw|deg|ms|s)?(?![A-Za-z0-9_])/g;
    for (const m of body.matchAll(re)) {
      const num = m[1] ?? '';
      const s = base + (m.index ?? 0);
      push(s, s + num.length, 'number', num, Number(num), m[2] ?? '');
    }
  }
}

/** Apply literal replacements to one file's text. Edits must not overlap. */
/** Space-separated names, at least one of them compound (`items-center`, `hover:bg-black`). */
function isSymbolList(body: string): boolean {
  const tokens = body.trim().split(/\s+/);
  return (
    tokens.length > 0 &&
    tokens.every((t) => /^!?-?[a-z][a-z0-9:/.[\]%#_()-]*$/i.test(t)) &&
    tokens.some((t) => /[-:]/.test(t))
  );
}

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

/** The #rrggbb a colour literal stands for, whatever its spelling. */
export function colorHex(rgb: number): string {
  return '#' + rgb.toString(16).padStart(6, '0');
}
