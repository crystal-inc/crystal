import type { CrystalAttrValue } from '../model/types';
import { readAttrValue, type TextDialect } from './values';

/**
 * One problem reading a tag. `message` is the full text a diagnostic shows; a value error
 * also names its `attr` and what the reader `expected` and `got`.
 */
export interface TagError {
  readonly message: string;
  readonly attr?: string;
  readonly expected?: string;
  readonly got?: string;
}

export interface TagToken {
  readonly kind: 'open' | 'close' | 'selfClose';
  readonly name: string;
  readonly attrs: Record<string, CrystalAttrValue>;
  readonly start: number;
  /** Index just past the tag. */
  readonly end: number;
  readonly errors: TagError[];
  /** Input ended inside the tag (lenient only; strict reports an error instead). */
  readonly truncated: boolean;
}

const NAME = /^[A-Za-z][A-Za-z0-9_.-]*/;
const WS = /^\s+/;

/**
 * Reads the tag starting exactly at `pos` (which must be `<`). Returns `null` if it is not a tag.
 * `dialect` decides which value spellings are read (see `readAttrValue`).
 */
export function readTag(
  src: string,
  pos: number,
  lenient: boolean,
  dialect: TextDialect = 'v1',
): TagToken | null {
  if (src[pos] !== '<') return null;
  let i = pos + 1;
  const isClose = src[i] === '/';
  if (isClose) i += 1;
  const nameMatch = NAME.exec(src.slice(i));
  if (!nameMatch) return null;
  const name = nameMatch[0];
  i += name.length;
  const attrs: Record<string, CrystalAttrValue> = {};
  const errors: TagError[] = [];
  for (;;) {
    const ws = WS.exec(src.slice(i));
    if (ws) i += ws[0].length;
    if (i >= src.length) {
      if (!lenient) errors.push({ message: `unterminated tag <${name}>` });
      return {
        kind: isClose ? 'close' : 'open',
        name,
        attrs,
        start: pos,
        end: src.length,
        errors,
        truncated: true,
      };
    }
    if (src[i] === '>')
      return {
        kind: isClose ? 'close' : 'open',
        name,
        attrs,
        start: pos,
        end: i + 1,
        errors,
        truncated: false,
      };
    if (src[i] === '/' && src[i + 1] === '>')
      return {
        kind: 'selfClose',
        name,
        attrs,
        start: pos,
        end: i + 2,
        errors,
        truncated: false,
      };
    const attrMatch = NAME.exec(src.slice(i));
    if (!attrMatch) {
      errors.push({ message: `unexpected "${src[i]}" in <${name}>` });
      i += 1;
      continue;
    }
    const attr = attrMatch[0];
    i += attr.length;
    if (src[i] !== '=') {
      attrs[attr] = true; // JSX boolean shorthand
      continue;
    }
    i += 1;
    const result = readAttrValue(src, i, lenient, dialect);
    if ('error' in result) {
      errors.push({
        message: `${attr}: ${result.error}`,
        attr,
        ...(result.expected === undefined ? {} : { expected: result.expected }),
        ...(result.got === undefined ? {} : { got: result.got }),
      });
      if (result.end >= src.length) {
        return {
          kind: isClose ? 'close' : 'open',
          name,
          attrs,
          start: pos,
          end: src.length,
          errors,
          truncated: true,
        };
      }
      i = Math.max(result.end, i + 1);
      continue;
    }
    attrs[attr] = result.value;
    i = result.end;
  }
}

/** If a `{/* … *\/}` comment starts at `pos`, returns the index past it; otherwise `pos`. */
export function skipComment(src: string, pos: number): number {
  if (!src.startsWith('{/*', pos)) return pos;
  const close = src.indexOf('*/}', pos + 3);
  return close === -1 ? src.length : close + 3;
}

export function lineColumn(
  src: string,
  pos: number,
): { line: number; column: number } {
  let line = 1;
  let last = 0;
  for (let i = 0; i < pos && i < src.length; i += 1) {
    if (src[i] === '\n') {
      line += 1;
      last = i + 1;
    }
  }
  return { line, column: pos - last + 1 };
}
