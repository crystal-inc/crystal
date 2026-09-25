import { describe, it, expect } from 'vitest';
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
  TEXT_SPAN_RECORD_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';

/** Minimal span with sensible defaults — callers override only what they test. */
function span(text: string, overrides: Partial<FlatTextSpan> = {}): FlatTextSpan {
  return {
    fontId: 1,
    pmStart: 0,
    text,
    fontSize: 16,
    fontWeight: 400,
    color: 0x000000ff,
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
      color: 0xff0000ff,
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
      TEXT_CONTAINER_HEADER_SIZE + TEXT_PARAGRAPH_HEADER_SIZE + 2 * TEXT_SPAN_RECORD_SIZE;
    const enc = new TextEncoder();
    const blobBytes = enc.encode(spanA.text).length + enc.encode(spanB.text).length;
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
