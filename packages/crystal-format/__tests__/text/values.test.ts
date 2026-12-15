import { describe, expect, it } from 'vitest';
import {
  escapeText,
  printAttrValue,
  readAttrValue,
  unescapeText,
} from '../../src/text/values';
import { readTag, skipComment } from '../../src/text/tokenizer';

describe('attribute values', () => {
  it('prints strings quoted and everything else in braces', () => {
    expect(printAttrValue('Hero')).toBe('"Hero"');
    expect(printAttrValue('say "hi"')).toBe('"say \\"hi\\""');
    expect(printAttrValue(48)).toBe('{48}');
    expect(printAttrValue(true)).toBe('{true}');
    expect(printAttrValue(null)).toBe('{null}');
    expect(printAttrValue([1, 2])).toBe('{[1,2]}');
    expect(printAttrValue({ b: 1, a: [2] })).toBe('{{"a":[2],"b":1}}');
  });

  it('reads quoted strings, braced JSON and (leniently) bare literals', () => {
    expect(readAttrValue('"Hero" x', 0, false)).toEqual({
      value: 'Hero',
      end: 6,
    });
    expect(readAttrValue('{[1, {"a": 2}]}', 0, false)).toEqual({
      value: [1, { a: 2 }],
      end: 15,
    });
    expect(readAttrValue('{ tokens.color.text }', 0, false)).toMatchObject({
      error: expect.stringContaining('JSON'),
    });
    expect(readAttrValue('48 y', 0, true)).toEqual({ value: 48, end: 2 });
    expect(readAttrValue('48 y', 0, false)).toMatchObject({
      error: expect.any(String),
    });
    expect(readAttrValue('false}', 0, true)).toEqual({ value: false, end: 5 });
    expect(readAttrValue('{[1,', 0, true)).toMatchObject({
      error: expect.stringContaining('unterminated'),
    });
  });

  it('escapes and unescapes text content losslessly', () => {
    const raw = 'a < b & c > d\nnext {x}';
    expect(escapeText(raw)).toBe('a &lt; b &amp; c &gt; d&#10;next {x}');
    expect(unescapeText(escapeText(raw))).toBe(raw);
  });
});

describe('readTag', () => {
  it('reads open, close and self-closing tags with attributes', () => {
    expect(readTag('<Frame id="a" x={1} clip={true}>', 0, false)).toMatchObject(
      {
        kind: 'open',
        name: 'Frame',
        attrs: { id: 'a', x: 1, clip: true },
        end: 32,
        errors: [],
      },
    );
    expect(readTag('</Frame>', 0, false)).toMatchObject({
      kind: 'close',
      name: 'Frame',
      end: 8,
    });
    expect(readTag('<Rect id="r" />', 0, false)).toMatchObject({
      kind: 'selfClose',
      name: 'Rect',
      end: 15,
    });
  });

  it('marks a tag cut off by end of input as truncated in lenient mode', () => {
    const tag = readTag('<Text id="t" x={4', 0, true);
    expect(tag).toMatchObject({ kind: 'open', name: 'Text', truncated: true });
    expect(tag?.attrs).toEqual({ id: 't' });
  });

  it('records an attribute error and keeps reading in lenient mode', () => {
    const tag = readTag('<Rect id="r" x={oops} y={2} />', 0, true);
    expect(tag?.attrs).toEqual({ id: 'r', y: 2 });
    expect(tag?.errors[0]?.message).toContain('x');
  });

  it('skips JSX comments', () => {
    const src = '{/* 12 children */}<Rect />';
    expect(skipComment(src, 0)).toBe(19);
    expect(skipComment(src, 19)).toBe(19);
  });
});
