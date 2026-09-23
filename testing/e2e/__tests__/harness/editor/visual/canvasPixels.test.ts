import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { encode } from 'fast-png';

import {
  channelDistance,
  contourMaskChangeFraction,
  contourMaskDistance,
  createContourSettlementObserver,
  darkestCanvasPixel,
  readCanvasPixel,
} from '../../../../harness/editor/visual/canvasPixels.ts';

const BACKGROUND = Object.freeze({ r: 250, g: 250, b: 250, a: 255 });
const FILL = Object.freeze({ r: 217, g: 217, b: 217, a: 255 });
const SELECTION_CHROME = Object.freeze({ r: 45, g: 120, b: 220, a: 255 });

function maskCapture(
  width: number,
  height: number,
  contains: (x: number, y: number) => boolean,
  antialias?: (x: number, y: number) => boolean,
  chrome?: (x: number, y: number) => boolean,
): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = chrome?.(x, y)
        ? SELECTION_CHROME
        : contains(x, y)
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
      {
        changedPixels: 0,
        comparedPixels: 256,
        totalPixels: 256,
        beforeForegroundPixels: 100,
        afterForegroundPixels: 100,
        beforeUnknownPixels: 0,
        afterUnknownPixels: 0,
      },
    );
  });

  it('excludes moving third-colour selection chrome without hiding a real contour mismatch', () => {
    const square = (x: number, y: number) =>
      x >= 4 && x <= 11 && y >= 4 && y <= 11;
    const chromeBefore = (x: number, y: number) =>
      x <= 1 && y <= 3;
    const chromeAfter = (x: number, y: number) =>
      x >= 14 && y >= 12;
    const staticDistance = contourMaskDistance(
      maskCapture(16, 16, square, undefined, chromeBefore),
      maskCapture(16, 16, square, undefined, chromeAfter),
      { fill: FILL, background: BACKGROUND },
    );

    assert.deepEqual(staticDistance, {
      changedPixels: 0,
      comparedPixels: 240,
      totalPixels: 256,
      beforeForegroundPixels: 64,
      afterForegroundPixels: 64,
      beforeUnknownPixels: 8,
      afterUnknownPixels: 8,
    });

    const rounded = (x: number, y: number) => {
      const dx = Math.max(0, 5 - x, x - 18);
      const dy = Math.max(0, 5 - y, y - 14);
      return dx * dx + dy * dy <= 25;
    };
    const stretched = (x: number, y: number) => {
      const dx = Math.max(0, 2 - x, x - 21) / 2;
      const dy = Math.max(0, 6 - y, y - 13);
      return dx * dx + dy * dy <= 16;
    };
    const movedChromeBefore = (x: number, y: number) =>
      x >= 9 && x <= 10 && y >= 8 && y <= 11;
    const movedChromeAfter = (x: number, y: number) =>
      x >= 12 && x <= 13 && y >= 8 && y <= 11;
    const mismatch = contourMaskDistance(
      maskCapture(24, 20, rounded, undefined, movedChromeBefore),
      maskCapture(24, 20, stretched, undefined, movedChromeAfter),
      { fill: FILL, background: BACKGROUND },
    );

    assert.equal(mismatch.beforeUnknownPixels, 8);
    assert.equal(mismatch.afterUnknownPixels, 8);
    assert.ok(
      mismatch.changedPixels / mismatch.totalPixels > 0.05,
      JSON.stringify(mismatch),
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

describe('contourMaskChangeFraction', () => {
  it('rejects 4.9% fixed-region change when unknown exclusion makes the comparable ratio exceed 5%', () => {
    const distance = {
      changedPixels: 49,
      comparedPixels: 950,
      totalPixels: 1_000,
      beforeForegroundPixels: 100,
      afterForegroundPixels: 149,
      beforeUnknownPixels: 25,
      afterUnknownPixels: 25,
    } as const;
    assert.ok(distance.changedPixels / distance.comparedPixels > 0.05);
    assert.equal(contourMaskChangeFraction(distance), 0.049);
    assert.equal(contourMaskChangeFraction(distance) > 0.05, false);
  });
});

describe('createContourSettlementObserver', () => {
  it('rejects a one-poll-later contour jump after the first agreement', () => {
    const settlement = createContourSettlementObserver({
      maxMismatch: 0.005,
      requiredMatchingCaptures: 3,
    });

    assert.equal(settlement.observe(0), false);
    assert.throws(() => settlement.observe(0.006), /post-release contour jump/);
  });

  it('settles only after three consecutive agreeing public captures', () => {
    const settlement = createContourSettlementObserver({
      maxMismatch: 0.005,
      requiredMatchingCaptures: 3,
    });

    assert.equal(settlement.observe(0.005), false);
    assert.equal(settlement.observe(0.004), false);
    assert.equal(settlement.observe(0), true);
  });
});
