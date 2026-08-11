import assert from 'node:assert/strict';
import test from 'node:test';

import { encode } from 'fast-png';

import {
  glyphMaskDistance,
  glyphMaskFromPng,
} from '../../../../harness/editor/visual/glyphMask.ts';

function probePng(draw: (data: Uint8Array) => void): Buffer {
  const width = 12;
  const height = 8;
  const data = new Uint8Array(width * height * 3).fill(255);
  draw(data);
  return Buffer.from(encode({ width, height, channels: 3, depth: 8, data }));
}

function darkPixel(data: Uint8Array, x: number, y: number): void {
  const offset = (y * 12 + x) * 3;
  data.fill(0, offset, offset + 3);
}

test('normalizes translated glyph ink while excluding the pale canvas grid', () => {
  const left = glyphMaskFromPng(
    probePng((data) => {
      darkPixel(data, 2, 2);
      darkPixel(data, 2, 3);
      darkPixel(data, 3, 3);
      data.fill(211, (6 * 12 + 10) * 3, (6 * 12 + 10) * 3 + 3);
    }),
  );
  const translated = glyphMaskFromPng(
    probePng((data) => {
      darkPixel(data, 7, 3);
      darkPixel(data, 7, 4);
      darkPixel(data, 8, 4);
    }),
  );

  assert.equal(glyphMaskDistance(left, translated), 0);
});

test('rejects a blank raster and distinguishes different glyph shapes', () => {
  assert.throws(
    () => glyphMaskFromPng(probePng(() => undefined)),
    /contains no dark ink/,
  );

  const vertical = glyphMaskFromPng(
    probePng((data) => {
      darkPixel(data, 3, 2);
      darkPixel(data, 3, 3);
      darkPixel(data, 3, 4);
    }),
  );
  const horizontal = glyphMaskFromPng(
    probePng((data) => {
      darkPixel(data, 3, 2);
      darkPixel(data, 4, 2);
      darkPixel(data, 5, 2);
    }),
  );

  assert.ok(glyphMaskDistance(vertical, horizontal) > 0);
});
