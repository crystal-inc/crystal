import { describe, it, expect, vi } from 'vitest';
import { scanUsedGlyphs } from '../../../../src/shapes/text/sdf/usedGlyphScanner';

// Stub Skia shaper. Real shaper integration is exercised in Stage B integration.
const shapeStub = vi.fn(async (text: string) => {
  // Naive: glyph id = char code. Real shaper does much more.
  return Array.from(text).map((c) => c.codePointAt(0)!);
});

describe('scanUsedGlyphs', () => {
  it('returns deduplicated glyph IDs across multiple text strings', async () => {
    const ids = await scanUsedGlyphs(['hello', 'world'], shapeStub);
    // 'hello' -> [h, e, l, l, o], 'world' -> [w, o, r, l, d]
    // Dedupe to {h, e, l, o, w, r, d} = 7 distinct
    expect(ids.size).toBe(7);
    expect(ids.has('h'.codePointAt(0)!)).toBe(true);
    expect(ids.has('d'.codePointAt(0)!)).toBe(true);
  });
  it('returns empty set for empty input', async () => {
    const ids = await scanUsedGlyphs([], shapeStub);
    expect(ids.size).toBe(0);
  });
});
