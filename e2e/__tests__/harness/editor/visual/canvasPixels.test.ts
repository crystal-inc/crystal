import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { encode } from 'fast-png';

import {
  channelDistance,
  contourMaskDistance,
  darkestCanvasPixel,
  readCanvasPixel,
} from '../../../../harness/editor/visual/canvasPixels.ts';

const BACKGROUND = Object.freeze({ r: 250, g: 250, b: 250, a: 255 });
const FILL = Object.freeze({ r: 217, g: 217, b: 217, a: 255 });

function maskCapture(
  width: number,
  height: number,
  contains: (x: number, y: number) => boolean,
  antialias?: (x: number, y: number) => boolean,
): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = contains(x, y)
        ? FILL
        : antialias?.(x, y)
          ? { r: 232, g: 232, b: 232, a: 255 }
          : BACKGROUND;
      const offset = (y * width + x) * 4;
      data.set([pixel.r, pixel.g, pixel.b, pixel.a], offset);
    }
  }
  return Buffer.from(encode({ width, height, channels: 4, depth: 8, data }));
}

/** A 4x4 RGBA capture, white unless the caller darkened a pixel. */
function capture(
  darken: (data: Uint8Array, at: (x: number, y: number) => number) => void,
): Buffer {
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
    assert.equal(
      darkestCanvasPixel(png, { x: 0, y: 0, width: 1, height: 1 }).r,
      10,
    );
  });

  it('sees only the region it was given', () => {
    // The ink sits in the top half; a query over the bottom half must report
    // the bare surface, or a control sample taken below a caption would report
    // the caption and no contract could tell them apart.
    const png = capture((data, at) => {
      data[at(0, 0)] = 0;
    });

    const bottom = darkestCanvasPixel(png, {
      x: 0,
      y: 0.5,
      width: 1,
      height: 0.5,
    });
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

describe('contourMaskDistance', () => {
  it('tolerates a one-device-pixel antialias boundary displacement', () => {
    const before = maskCapture(
      16,
      16,
      (x, y) => x >= 4 && x <= 11 && y >= 4 && y <= 11,
      (x, y) => x >= 3 && x <= 12 && y >= 3 && y <= 12,
    );
    const after = maskCapture(
      16,
      16,
      (x, y) => x >= 5 && x <= 12 && y >= 4 && y <= 11,
      (x, y) => x >= 4 && x <= 13 && y >= 3 && y <= 12,
    );

    assert.deepEqual(
      contourMaskDistance(before, after, {
        fill: FILL,
        background: BACKGROUND,
      }),
      { changedPixels: 0, totalPixels: 256 },
    );
  });

  it('reports an elliptically stretched rounded corner beyond the dilation', () => {
    const rounded = maskCapture(24, 20, (x, y) => {
      const dx = Math.max(0, 5 - x, x - 18);
      const dy = Math.max(0, 5 - y, y - 14);
      return dx * dx + dy * dy <= 25;
    });
    const stretched = maskCapture(24, 20, (x, y) => {
      const dx = Math.max(0, 2 - x, x - 21) / 2;
      const dy = Math.max(0, 6 - y, y - 13);
      return dx * dx + dy * dy <= 16;
    });

    const result = contourMaskDistance(rounded, stretched, {
      fill: FILL,
      background: BACKGROUND,
    });
    assert.equal(result.totalPixels, 480);
    assert.ok(result.changedPixels > 24, JSON.stringify(result));
  });

  it('requires equal-size RGBA captures', () => {
    const left = maskCapture(4, 4, () => false);
    const right = maskCapture(5, 4, () => false);

    assert.throws(
      () =>
        contourMaskDistance(left, right, {
          fill: FILL,
          background: BACKGROUND,
        }),
      /same dimensions/,
    );
  });
});
