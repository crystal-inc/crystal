import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHarfBuzz } from '../../src/shapes/text/harfbuzzjs/loader';

const INTER_TTF = join(
  __dirname,
  '../../../../apps/web/src/assets/fonts/InterVariable.ttf',
);

describe('Spike 1 — Inter cmap size', () => {
  it('Inter Variable cmap is within EAGER_CODEPOINT_LIMIT headroom', async () => {
    const hb = await loadHarfBuzz();
    const bytes = readFileSync(INTER_TTF);
    const blob = new hb.Blob(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const face = new hb.Face(blob, 0);
    // harfbuzzjs's Face.collectUnicodes() returns a Uint32Array of supported
    // Unicode code points (per its dist/index.d.mts) — read its `.length`.
    const codepoints = face.collectUnicodes();
    const size = codepoints.length;

    console.log(`[spike-1] Inter Variable cmap size: ${size} codepoints`);

    // Acceptance: between 1800 and 5000. If > 4000, EAGER_CODEPOINT_LIMIT
    // (currently 5000) needs to rise. If < 1500, font parsing may be broken.
    expect(size).toBeGreaterThanOrEqual(1800);
    expect(size).toBeLessThan(5000);
  });
});
