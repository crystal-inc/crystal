import assert from 'node:assert/strict';
import test from 'node:test';

import { parseFontOracleMetadata } from '../../../../harness/editor/visual/fontOracle.ts';

test('accepts only oracle metadata that proves glyph coverage and painted ink', () => {
  assert.deepEqual(
    parseFontOracleMetadata(
      JSON.stringify({
        probe: 'Glaze 2026',
        glyphIds: [1, 2, 3],
        targetInkPixels: 100,
        interInkPixels: 90,
      }),
    ),
    {
      probe: 'Glaze 2026',
      glyphIds: [1, 2, 3],
      targetInkPixels: 100,
      interInkPixels: 90,
    },
  );

  for (const invalid of [
    {
      probe: 'Glaze',
      glyphIds: [1, 0],
      targetInkPixels: 100,
      interInkPixels: 90,
    },
    { probe: 'Glaze', glyphIds: [1], targetInkPixels: 0, interInkPixels: 90 },
    { probe: 'Glaze', glyphIds: [], targetInkPixels: 100, interInkPixels: 90 },
  ]) {
    assert.throws(
      () => parseFontOracleMetadata(JSON.stringify(invalid)),
      /did not prove glyph coverage and painted ink/,
    );
  }
});
