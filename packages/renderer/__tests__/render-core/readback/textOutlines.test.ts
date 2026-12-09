import { describe, expect, it } from 'vitest';
import { decodeTextOutlines } from '../../../src/render-core/readback/textOutlines';

/** render-core's `encode_text_outlines` wire, written by hand. */
function encode(
  revision: number,
  outlines: readonly {
    paragraph: number;
    span: number;
    rgba: number;
    bounds: readonly [number, number, number, number];
    d: string;
  }[],
): Uint8Array {
  const paths = outlines.map((outline) => new TextEncoder().encode(outline.d));
  const bytes = new Uint8Array(
    12 + paths.reduce((total, path) => total + 32 + path.length, 0),
  );
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 1, true);
  view.setUint32(4, revision, true);
  view.setUint32(8, outlines.length, true);
  let at = 12;
  outlines.forEach((outline, index) => {
    view.setUint32(at, outline.paragraph, true);
    view.setUint32(at + 4, outline.span, true);
    view.setUint32(at + 8, outline.rgba, true);
    outline.bounds.forEach((edge, edgeIndex) =>
      view.setFloat32(at + 12 + edgeIndex * 4, edge, true),
    );
    view.setUint32(at + 28, paths[index]!.length, true);
    bytes.set(paths[index]!, at + 32);
    at += 32 + paths[index]!.length;
  });
  return bytes;
}

describe('decodeTextOutlines', () => {
  it('reads every outline with its span, colour and bounds', () => {
    const bytes = encode(7, [
      {
        paragraph: 0,
        span: 1,
        rgba: 0,
        bounds: [1, 2, 5, 10],
        d: 'M1 2L5 10Z',
      },
      {
        paragraph: 2,
        span: 0,
        rgba: 0xff000080,
        bounds: [0, 8, 4, 9],
        d: 'M0 8H4V9H0Z',
      },
    ]);

    expect(decodeTextOutlines(bytes)).toEqual({
      revision: 7,
      outlines: [
        {
          paragraph: 0,
          span: 1,
          rgba: null,
          bounds: { x: 1, y: 2, width: 4, height: 8 },
          d: 'M1 2L5 10Z',
        },
        {
          paragraph: 2,
          span: 0,
          rgba: 0xff000080,
          bounds: { x: 0, y: 8, width: 4, height: 1 },
          d: 'M0 8H4V9H0Z',
        },
      ],
    });
  });

  it('refuses a record that is truncated, padded or of another version', () => {
    const bytes = encode(1, [
      { paragraph: 0, span: 0, rgba: 0, bounds: [0, 0, 1, 1], d: 'M0 0Z' },
    ]);
    const otherVersion = bytes.slice();
    new DataView(otherVersion.buffer).setUint32(0, 2, true);
    const padded = new Uint8Array(bytes.length + 1);
    padded.set(bytes);

    expect(decodeTextOutlines(bytes.subarray(0, bytes.length - 1))).toBeNull();
    expect(decodeTextOutlines(padded)).toBeNull();
    expect(decodeTextOutlines(otherVersion)).toBeNull();
  });
});
