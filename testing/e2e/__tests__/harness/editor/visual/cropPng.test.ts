import assert from 'node:assert/strict';
import test from 'node:test';

import { decode, encode } from 'fast-png';

import { cropPngToRect } from '../../../../harness/editor/visual/cropPng.ts';

function sourcePng(): Buffer {
  const width = 8;
  const height = 6;
  const data = new Uint8Array(width * height * 3).fill(255);
  for (let y = 2; y < 4; y += 1) {
    for (let x = 2; x < 6; x += 1) {
      data.fill(0, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  return Buffer.from(encode({ width, height, channels: 3, depth: 8, data }));
}

test('crops a target expressed in source-screen coordinates at image scale', () => {
  const cropped = decode(
    cropPngToRect(
      sourcePng(),
      { x: 100, y: 50, width: 4, height: 3 },
      { x: 101, y: 51, width: 2, height: 1 },
    ),
  );

  assert.equal(cropped.width, 4);
  assert.equal(cropped.height, 2);
  assert.ok(cropped.data.every((channel) => channel === 0));
});

test('keeps optional padding inside the source image', () => {
  const cropped = decode(
    cropPngToRect(
      sourcePng(),
      { x: 0, y: 0, width: 8, height: 6 },
      { x: 0, y: 0, width: 2, height: 2 },
      1,
    ),
  );

  assert.equal(cropped.width, 3);
  assert.equal(cropped.height, 3);
});
