import { canonicalString } from '../model/canonical';
import { canonicalizeValue } from '../model/numbers';
import type { CrystalAttrValue } from '../model/types';

/**
 * The text dialect a value is spelled in. `'v1'` is the `.crystal` file; `'agent'` is the
 * agent dialect (`text/agentDialect/`): v1 plus additive spellings such as `'…'` strings.
 */
export type TextDialect = 'v1' | 'agent';

/**
 * `"json string"` or `{json}`. In the agent dialect a string prints as `'…'` when it reads
 * back verbatim (no `'`, no control character), which costs no escapes inside a JSON tool call.
 */
export function printAttrValue(
  value: CrystalAttrValue,
  dialect: TextDialect = 'v1',
): string {
  if (typeof value === 'string')
    return dialect === 'agent' && singleQuotable(value)
      ? `'${value}'`
      : JSON.stringify(value);
  return `{${canonicalString(canonicalizeValue(value))}}`;
}

// A single-quoted value is read verbatim up to the next `'`: no escapes exist in it.
function singleQuotable(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0x27 || code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

/**
 * Printed text ends a section or tag at the first literal `</…>`, so JSON carrying
 * markup (a token's value, a behavior entry's code) must never contain one.
 * Escaping every `<` as the JSON escape `\u003c` keeps the text inert there while
 * `JSON.parse` still reads the identical string back.
 */
export function inertJson(json: string): string {
  return json.replace(/</g, '\\u003c');
}

/**
 * A value that could not be read. `expected` / `got` say what the reader wanted and what it
 * found (a short excerpt), for a writer to correct the value in one round.
 */
export interface ReadValueError {
  readonly error: string;
  readonly end: number;
  readonly expected?: string;
  readonly got?: string;
}

export type ReadValueResult =
  { value: CrystalAttrValue; end: number } | ReadValueError;

const EXCERPT_CHARS = 40;

function excerpt(src: string, pos: number): string {
  const rest = src.slice(pos);
  const cut = rest.search(/[\s>]/);
  const word = cut === -1 ? rest : rest.slice(0, cut);
  return word.length > EXCERPT_CHARS
    ? `${word.slice(0, EXCERPT_CHARS - 1)}…`
    : word;
}

/**
 * Reads one attribute value at `pos`: `"json string"`, `{json}` or, leniently, a bare literal.
 * The agent dialect also reads `'…'` (verbatim, as in JSX).
 */
export function readAttrValue(
  src: string,
  pos: number,
  lenient: boolean,
  dialect: TextDialect = 'v1',
): ReadValueResult {
  const first = src[pos];
  if (first === '"') return readJsonString(src, pos);
  if (first === '{') return readBraced(src, pos);
  if (first === "'" && dialect === 'agent') return readSingleQuoted(src, pos);
  const expected = dialect === 'agent' ? `"…", '…' or {…}` : `"…" or {…}`;
  if (!lenient)
    return {
      error: `expected ${expected} at ${pos}`,
      end: pos,
      expected,
      got: excerpt(src, pos),
    };
  const match = /^[^\s/>{}"]+/.exec(src.slice(pos));
  if (!match)
    return {
      error: `expected a value at ${pos}`,
      end: pos,
      expected,
      got: excerpt(src, pos),
    };
  const raw = match[0];
  const end = pos + raw.length;
  if (raw === 'true') return { value: true, end };
  if (raw === 'false') return { value: false, end };
  if (raw === 'null') return { value: null, end };
  const number = Number(raw);
  if (Number.isFinite(number)) return { value: number, end };
  return { value: raw, end };
}

function readSingleQuoted(src: string, pos: number): ReadValueResult {
  const close = src.indexOf("'", pos + 1);
  if (close === -1)
    return {
      error: `unterminated string at ${pos}`,
      end: src.length,
      expected: "a closing '",
      got: excerpt(src, pos),
    };
  return { value: src.slice(pos + 1, close), end: close + 1 };
}

function readJsonString(src: string, pos: number): ReadValueResult {
  let i = pos + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') i += 2;
    else if (ch === '"') {
      try {
        return {
          value: JSON.parse(src.slice(pos, i + 1)) as string,
          end: i + 1,
        };
      } catch {
        return {
          error: `invalid string escape at ${pos}`,
          end: i + 1,
          expected: 'a JSON string',
          got: excerpt(src, pos),
        };
      }
    } else i += 1;
  }
  return {
    error: `unterminated string at ${pos}`,
    end: src.length,
    expected: 'a closing "',
    got: excerpt(src, pos),
  };
}

function readBraced(src: string, pos: number): ReadValueResult {
  let depth = 0;
  let inString = false;
  for (let i = pos; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) {
        const inner = src.slice(pos + 1, i).trim();
        try {
          return {
            value: canonicalizeValue(JSON.parse(inner) as CrystalAttrValue),
            end: i + 1,
          };
        } catch {
          return {
            error: `expected JSON inside braces at ${pos}: ${inner.slice(0, 40)}`,
            end: i + 1,
            expected: 'JSON inside {…}',
            got: excerpt(src, pos),
          };
        }
      }
    }
  }
  return {
    error: `unterminated braces at ${pos}`,
    end: src.length,
    expected: 'a closing }',
    got: excerpt(src, pos),
  };
}

export function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '&#10;');
}

export function unescapeText(text: string): string {
  return text.replace(/&(amp|lt|gt|#10);/g, (_, name: string) =>
    name === 'amp' ? '&' : name === 'lt' ? '<' : name === 'gt' ? '>' : '\n',
  );
}
