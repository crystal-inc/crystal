import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { flattenTextDoc } from '../../../src/render-core/readback/flattenTextDoc';
import {
  makeFragmentFromParagraphs,
  makeFragmentFromPlainText,
} from '../../shapes/text/_fixtures';
import {
  measureText,
  encodeText,
  type FlatTextDoc,
  type FlatTextSpan,
} from '../../../src/render-core/delta/encodeSections';
import {
  TEXT_CONTAINER_HEADER_SIZE,
  TEXT_CONTAINER_OFFSETS,
  TEXT_PARAGRAPH_HEADER_SIZE,
  TEXT_PARAGRAPH_OFFSETS,
  TEXT_SPAN_RECORD_SIZE,
  TEXT_SPAN_OFFSETS,
} from '../../../src/render-core/generated/deltaLayoutV2';

/** Minimal span with sensible defaults — callers override only what they test. */
function span(
  text: string,
  overrides: Partial<FlatTextSpan> = {},
): FlatTextSpan {
  return {
    fontId: 1,
    pmStart: 0,
    text,
    fontSize: 16,
    fontWeight: 400,
    fills: [],
    letterSpacing: 0,
    letterSpacingUnit: 'px',
    lineHeight: 0,
    lineHeightUnit: 'auto',
    fontStyle: 'normal',
    textCase: 'none',
    textDecoration: 'none',
    decorationStyle: null,
    decorationColor: null,
    decorationThickness: null,
    decorationOffset: null,
    ...overrides,
  };
}

describe('encodeText', () => {
  it('normalizes maxLines before writing the signed i32 wire field', () => {
    const doc: FlatTextDoc = {
      autoResize: 'fixed',
      verticalAlign: 'top',
      textTruncation: 'ending',
      maxLines: 2 ** 31,
      paragraphs: [],
    };
    const view = new DataView(new ArrayBuffer(measureText(doc)));

    encodeText(view, 0, doc);

    expect(view.getInt32(TEXT_CONTAINER_OFFSETS.maxLines, true)).toBe(
      1_000_000,
    );
  });

  it('returns the measured size and lays the trailing blob out as concatenated span text', () => {
    const spanA = span('Hello ', {
      fontId: 1,
      pmStart: 1,
      fontWeight: 700,
      fills: [],
    });
    const spanB = span('world', {
      fontId: 2,
      pmStart: 7,
      fontStyle: 'italic',
      letterSpacing: 50,
      letterSpacingUnit: 'percent',
      lineHeight: 120,
      lineHeightUnit: 'percent',
      textDecoration: 'underline',
      decorationStyle: 'wavy',
    });

    const doc: FlatTextDoc = {
      autoResize: 'fixed',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
      paragraphs: [
        {
          textAlign: 'left',
          listStyle: 'none',
          paragraphSpacing: 0,
          paragraphIndent: 0,
          listLevel: 0,
          spans: [spanA, spanB],
        },
      ],
    };

    const size = measureText(doc);

    // Headers + records + the two UTF-8 span blobs.
    const headerBytes =
      TEXT_CONTAINER_HEADER_SIZE +
      TEXT_PARAGRAPH_HEADER_SIZE +
      2 * (TEXT_SPAN_RECORD_SIZE + 2);
    const enc = new TextEncoder();
    const blobBytes =
      enc.encode(spanA.text).length + enc.encode(spanB.text).length;
    expect(size).toBe(headerBytes + blobBytes);

    const buf = new ArrayBuffer(size);
    const view = new DataView(buf);
    const end = encodeText(view, 0, doc);

    // Offset accounting is consistent: the writer lands exactly at the size.
    expect(end).toBe(size);

    // The trailing blob decodes to the concatenation of the span texts, in order.
    const blob = new Uint8Array(buf, headerBytes, blobBytes);
    expect(new TextDecoder().decode(blob)).toBe(`${spanA.text}${spanB.text}`);
  });
});

it.each([
  { strategy: undefined, flags: 0 },
  { strategy: 'wrap' as const, flags: 0 },
])(
  'encodes wrapping in the reserved paragraph field without shifting records ($strategy)',
  ({ strategy, flags }) => {
    const doc: FlatTextDoc = {
      autoResize: 'auto-height',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
      paragraphs: [
        {
          textAlign: 'center',
          textWrapStrategy: strategy,
          listStyle: 'none',
          paragraphSpacing: 0,
          paragraphIndent: 0,
          listLevel: 0,
          spans: [span('Caption')],
        },
      ],
    };
    const view = new DataView(new ArrayBuffer(measureText(doc)));
    const end = encodeText(view, 0, doc);
    expect(end).toBe(measureText(doc));
    expect(TEXT_PARAGRAPH_HEADER_SIZE).toBe(16);
    expect(TEXT_PARAGRAPH_OFFSETS.flags).toBe(14);
    expect(
      view.getUint16(
        TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_OFFSETS.flags,
        true,
      ),
    ).toBe(flags);
    expect(
      view.getUint32(
        TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_HEADER_SIZE,
        true,
      ),
    ).toBe(1);
  },
);

const TEXT_CONTAINER = {
  autoResize: 'auto-both',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
} as const;

describe('flattenTextDoc for the shared TEXT payload', () => {
  it('resolves unmarked defaults, rich range fills, and explicitly empty fills', () => {
    const defaults = [
      {
        referenceId: 'base',
        visible: true,
        opacity: 0.4,
        paint: { type: 'solid' as const, color: { r: 0, g: 1, b: 0, a: 0.5 } },
      },
    ];
    const range = [
      {
        referenceId: 'range',
        visible: true,
        opacity: 0.8,
        paint: { type: 'linear' as const, angle: 0, stops: [] },
      },
    ];
    const doc = makeFragmentFromPlainText('ABC');
    const text = (doc.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.format(1, 1, { fills: { value: range } });
    text.format(2, 1, { fills: { value: [] } });

    const flat = flattenTextDoc(
      { ...TEXT_CONTAINER, doc },
      () => 1,
      undefined,
      undefined,
      defaults,
    );

    expect(
      flat.paragraphs[0]!.spans.map(({ text, fills }) => [text, fills]),
    ).toEqual([
      ['A', defaults],
      ['B', range],
      ['C', []],
    ]);
  });

  it('seeds the default line box for a caret-only document with one styled run', () => {
    const flat = flattenTextDoc(
      { ...TEXT_CONTAINER, doc: makeFragmentFromPlainText('') },
      () => 0,
    );

    expect(flat.paragraphs).toHaveLength(1);
    expect(flat.paragraphs[0]!.spans).toEqual([
      expect.objectContaining({
        text: '',
        fontId: 0,
        fontSize: 16,
        fontWeight: 400,
        fontStyle: 'normal',
        lineHeightUnit: 'auto',
      }),
    ]);
  });

  it('synthesizes typing style at the middle blank PM position without modifying authored runs', () => {
    const flat = flattenTextDoc(
      {
        ...TEXT_CONTAINER,
        doc: makeFragmentFromParagraphs(['A', '', 'B', 'Hello']),
      },
      (_family, weight) => (weight === 700 ? 1 : 0),
      {
        fontFamily: 'Lobster',
        fontWeight: 700,
        italic: true,
        fontSize: 30,
        lineHeight: { unit: 'px', value: 24 },
      },
    );

    // In the first three paragraphs the content starts at 1, 4 and 6.
    const expected = [
      {
        text: 'A',
        pmStart: 1,
        fontId: 0,
        fontSize: 16,
        fontWeight: 400,
        fontStyle: 'normal',
      },
      {
        text: '',
        pmStart: 4,
        fontId: 1,
        fontSize: 30,
        fontWeight: 700,
        fontStyle: 'italic',
        lineHeight: 24,
        lineHeightUnit: 'px',
      },
      {
        text: 'B',
        pmStart: 6,
        fontId: 0,
        fontSize: 16,
        fontWeight: 400,
        fontStyle: 'normal',
      },
      {
        text: 'Hello',
        fontId: 0,
        fontSize: 16,
        fontWeight: 400,
        fontStyle: 'normal',
      },
    ];
    expect(flat.paragraphs.map(({ spans }) => spans)).toEqual(
      expected.map((span) => [expect.objectContaining(span)]),
    );
  });

  it('carries authored balance and pretty policies through TEXT at the reserved paragraph offset', () => {
    const text = 'Less repetition. More imagination.';
    const doc = buildTextDocFragment([
      { attrs: { textWrapStrategy: 'balance' }, runs: [{ text, marks: [] }] },
      { attrs: { textWrapStrategy: 'pretty' }, runs: [{ text, marks: [] }] },
    ]);
    const flat = flattenTextDoc({ ...TEXT_CONTAINER, doc }, () => 1);
    expect(
      flat.paragraphs.map(({ textWrapStrategy }) => textWrapStrategy),
    ).toEqual(['balance', 'pretty']);

    const size = measureText(flat);
    const view = new DataView(new ArrayBuffer(size));
    expect(encodeText(view, 0, flat)).toBe(size);
    const first = TEXT_CONTAINER_HEADER_SIZE;
    const second =
      first + TEXT_PARAGRAPH_HEADER_SIZE + TEXT_SPAN_RECORD_SIZE + 2;
    expect(TEXT_PARAGRAPH_HEADER_SIZE).toBe(16);
    expect(TEXT_PARAGRAPH_OFFSETS.flags).toBe(14);
    expect(
      [first, second].map((offset) => view.getUint16(offset + 14, true)),
    ).toEqual([1, 2]);
    expect(
      [first, second].map((offset) => view.getUint32(offset + 16, true)),
    ).toEqual([1, 1]);
    expect(
      [first, second].map((offset) =>
        view.getUint32(offset + 16 + TEXT_SPAN_OFFSETS.pmStart, true),
      ),
    ).toEqual([1, 37]);
  });
});
