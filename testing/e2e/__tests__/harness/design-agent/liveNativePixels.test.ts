import assert from 'node:assert/strict';
import test from 'node:test';
import { encode } from 'fast-png';
import { assertNativeCanvasContent } from '../../../harness/design-agent/liveNativePixels.ts';
import { assertPersistedLiveLayers } from '../../../harness/design-agent/liveRunEvidence.ts';

function png(content: 'empty' | 'rectangle' | 'grid', color = 190): Buffer {
  const width = 64;
  const height = 64;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const filled =
        content === 'rectangle' && x >= 16 && x < 48 && y >= 16 && y < 48;
      const grid = content === 'grid' && (x % 8 === 0 || y % 8 === 0);
      data.set([filled || grid ? color : 30, 30, 30, 255], offset);
    }
  }
  return Buffer.from(encode({ width, height, data, channels: 4 }));
}

test('native pixels must contain a solid content area, not only shifted grid lines', () => {
  const empty = png('empty');
  assert.throws(
    () => assertNativeCanvasContent(empty, empty),
    /native content/,
  );
  assert.throws(
    () => assertNativeCanvasContent(empty, png('grid')),
    /solid native content/,
  );
  const proof = assertNativeCanvasContent(empty, png('rectangle'));
  assert.equal(proof.changedPixels, 1024);
  assert.equal(proof.largestChangedSquareSide, 32);
});

test('restored DOM layers cannot pass with an empty native canvas', () => {
  assertPersistedLiveLayers(
    {
      runId: 'run',
      documentId: 'doc',
      applicationId: 'saved',
      checkpointId: 'checkpoint',
      checkpointHash: 'hash',
      serverSequence: 1,
      rootIds: ['root'],
      completion: 'unverified',
    },
    [{ id: 'root', name: 'Rectangle', width: 100, height: 100 }],
  );
  assert.throws(
    () =>
      assertNativeCanvasContent(png('empty'), png('rectangle'), png('empty')),
    /restored native content/,
  );
});

test('the saved content survives reload with bounded pixel tolerance and equal dimensions', () => {
  const proof = assertNativeCanvasContent(
    png('empty'),
    png('rectangle'),
    png('rectangle', 198),
  );
  assert.equal(proof.restoredMatchRatio, 1);
  const wrongExtent = Buffer.from(
    encode({
      width: 1,
      height: 1,
      data: new Uint8Array([30, 30, 30, 255]),
      channels: 4,
    }),
  );
  assert.throws(
    () =>
      assertNativeCanvasContent(png('empty'), png('rectangle'), wrongExtent),
    /dimensions/,
  );
});
