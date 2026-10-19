import assert from 'node:assert/strict';
import test from 'node:test';
import {
  nativeCaptureRequest,
  decodeNativeRgba,
} from '../../../harness/teams/nativeCanvasReadback.ts';

test('native capture maps CSS bounds to top-left device pixels with bounded dimensions', () => {
  assert.deepEqual(
    nativeCaptureRequest({ x: 100, y: 50, width: 1200, height: 800 }, 2),
    { x: 0, y: 0, w: 2400, h: 1600 },
  );
  for (const dpr of [NaN, Infinity, 0, -1])
    assert.throws(() =>
      nativeCaptureRequest({ x: 0, y: 0, width: 100, height: 100 }, dpr),
    );
  assert.throws(() =>
    nativeCaptureRequest({ x: 0, y: 0, width: 5000, height: 5000 }, 2),
  );
  assert.throws(() =>
    nativeCaptureRequest({ x: 0, y: 0, width: 0, height: 100 }, 2),
  );
});

test('native RGBA accepts only exact rendered bytes and refuses empty, truncated or malformed readback', () => {
  assert.throws(() => decodeNativeRgba([1, 2, 3, 4], -1, -1));
  assert.throws(() => decodeNativeRgba([], NaN, 1));
  assert.deepEqual(
    decodeNativeRgba([255, 0, 255, 255], 1, 1),
    Uint8Array.of(255, 0, 255, 255),
  );
  for (const value of [
    [],
    new Array(4),
    [255, 0, 255],
    [255, 0, 256, 255],
    [255, 0, -1, 255],
    [255, 0, 1.5, 255],
    { data: [1, 2, 3, 4] },
  ])
    assert.throws(() => decodeNativeRgba(value, 1, 1));
});
