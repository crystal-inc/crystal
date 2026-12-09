import { canonicalString } from '../model/canonical';
import { canonicalizeValue } from '../model/numbers';
import type { CrystalAttrValue } from '../model/types';

export function printAttrValue(value: CrystalAttrValue): string {
  if (typeof value === 'string') return JSON.stringify(value);
  return `{${canonicalString(canonicalizeValue(value))}}`;
}

/**
 * Printed text ends a section or tag at the first literal `</…>`, so JSON carrying
 * markup — a token's value, a behavior entry's code — must never contain one.
 * Escaping every `<` as the JSON escape `\u003c` keeps the text inert there while
 * `JSON.parse` still reads the identical string back.
 */
export function inertJson(json: string): string {
  return json.replace(/</g, '\\u003c');
}

export type ReadValueResult =
  | { value: CrystalAttrValue; end: number }
  | { error: string; end: number };

/** Reads one attribute value at `pos`: `"json string"`, `{json}` or, leniently, a bare literal. */
export function readAttrValue(
  src: string,
  pos: number,
  lenient: boolean,
): ReadValueResult {
  const first = src[pos];
  if (first === '"') return readJsonString(src, pos);
  if (first === '{') return readBraced(src, pos);
  if (!lenient) return { error: `expected "…" or {…} at ${pos}`, end: pos };
  const match = /^[^\s/>{}"]+/.exec(src.slice(pos));
  if (!match) return { error: `expected a value at ${pos}`, end: pos };
  const raw = match[0];
  const end = pos + raw.length;
  if (raw === 'true') return { value: true, end };
  if (raw === 'false') return { value: false, end };
  if (raw === 'null') return { value: null, end };
  const number = Number(raw);
  if (Number.isFinite(number)) return { value: number, end };
  return { value: raw, end };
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
        return { error: `invalid string escape at ${pos}`, end: i + 1 };
      }
    } else i += 1;
  }
  return { error: `unterminated string at ${pos}`, end: src.length };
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
          };
        }
      }
    }
  }
  return { error: `unterminated braces at ${pos}`, end: src.length };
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
