import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { encode } from 'fast-png';

import {
  channelDistance,
  darkestCanvasPixel,
  readCanvasPixel,
} from '../../../../harness/editor/visual/canvasPixels.ts';

/** A 4x4 RGBA capture, white unless the caller darkened a pixel. */
function capture(darken: (data: Uint8Array, at: (x: number, y: number) => number) => void): Buffer {
  const width = 4;
  const height = 4;
  const data = new Uint8Array(width * height * 4).fill(255);
  darken(data, (x, y) => (y * width + x) * 4);
  return Buffer.from(encode({ width, height, channels: 4, depth: 8, data }));
}

/**
 * `darkestCanvasPixel` answers "is anything drawn in this box", which a single
 * sample cannot: glyphs are strokes with gaps, so one pixel lands on ink or on
 * the surface behind it depending on the font and the zoom.
 */
describe('darkestCanvasPixel', () => {
  it('finds ink a centre sample would miss', () => {
    // A pale 4x4 with one dark pixel off-centre — the shape of a caption box
    // holding a thin stroke.
    const png = capture((data, at) => {
      const offset = at(3, 1);
      data[offset] = 10;
      data[offset + 1] = 12;
      data[offset + 2] = 14;
    });

    assert.equal(readCanvasPixel(png, { x: 0.5, y: 0.5 }).r, 255);
    assert.equal(darkestCanvasPixel(png, { x: 0, y: 0, width: 1, height: 1 }).r, 10);
  });

  it('sees only the region it was given', () => {
    // The ink sits in the top half; a query over the bottom half must report
    // the bare surface, or a control sample taken below a caption would report
    // the caption and no contract could tell them apart.
    const png = capture((data, at) => {
      data[at(0, 0)] = 0;
    });

    const bottom = darkestCanvasPixel(png, { x: 0, y: 0.5, width: 1, height: 0.5 });
    const top = darkestCanvasPixel(png, { x: 0, y: 0, width: 1, height: 0.5 });

    assert.equal(bottom.r, 255);
    assert.equal(top.r, 0);
    assert.ok(channelDistance(top, bottom) > 24);
  });

  it('rejects a region that leaves the capture', () => {
    const png = capture(() => {});

    assert.throws(
      () => darkestCanvasPixel(png, { x: 0.5, y: 0, width: 0.9, height: 1 }),
      /0\.\.1 fraction/,
    );
  });
});
