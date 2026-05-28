import { describe, it, expect } from 'vitest';
import {
  extractAllCodepointsFromFace,
  EAGER_CODEPOINT_LIMIT,
} from '../../../../src/shapes/text/sdf/eagerCodepointExtractor';

/**
 * Fake Face — harfbuzzjs `Face.collectUnicodes()` returns Uint32Array, not Set.
 * The real type comes from `harfbuzzjs@1.2.0/dist/index.d.mts:128`.
 */
function makeFakeFace(codepoints: readonly number[]): any {
  const arr = new Uint32Array(codepoints);
  return {
    collectUnicodes() {
      return arr;
    },
  };
}

describe('extractAllCodepointsFromFace', () => {
  it('returns mode "eager" with codepoints when face cmap is under limit', () => {
    const face = makeFakeFace([65, 66, 67]);
    const result = extractAllCodepointsFromFace(face);
    expect(result.mode).toBe('eager');
    expect(result.codepoints).toBeDefined();
    expect(Array.from(result.codepoints!).sort((a, b) => a - b)).toEqual([65, 66, 67]);
  });

  it('returns mode "fallback" (no codepoints) when face cmap exceeds limit', () => {
    const big = Array.from({ length: EAGER_CODEPOINT_LIMIT + 100 }, (_, i) => i);
    const face = makeFakeFace(big);
    const result = extractAllCodepointsFromFace(face);
    expect(result.mode).toBe('fallback');
    expect(result.codepoints).toBeUndefined();
  });

  it('returns mode "eager" when cmap size equals the limit exactly (boundary inclusive)', () => {
    const exactly = Array.from({ length: EAGER_CODEPOINT_LIMIT }, (_, i) => i);
    const face = makeFakeFace(exactly);
    const result = extractAllCodepointsFromFace(face);
    expect(result.mode).toBe('eager');
    expect(result.codepoints!.size).toBe(EAGER_CODEPOINT_LIMIT);
  });

  it('exposes EAGER_CODEPOINT_LIMIT = 5000 (Inter at 2857 has 2x headroom)', () => {
    expect(EAGER_CODEPOINT_LIMIT).toBe(5000);
  });

  it('returns a ReadonlySet (not the underlying Uint32Array)', () => {
    const face = makeFakeFace([65, 66]);
    const result = extractAllCodepointsFromFace(face);
    expect(result.mode).toBe('eager');
    // ReadonlySet-shaped — has .has() and .size, not .length
    expect(result.codepoints?.has(65)).toBe(true);
    expect(result.codepoints?.size).toBe(2);
  });

  it('handles empty cmap (zero codepoints) — degenerate but valid', () => {
    const face = makeFakeFace([]);
    const result = extractAllCodepointsFromFace(face);
    expect(result.mode).toBe('eager');
    expect(result.codepoints?.size).toBe(0);
  });
});
