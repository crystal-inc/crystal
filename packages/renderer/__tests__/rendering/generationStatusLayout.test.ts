import { describe, it, expect } from 'vitest';
import { loaderDotIndex, dotColors } from '../../src/rendering/generationStatusLayout';
import { GENERATION_LOADER_DOT_ACTIVE_COLOR, GENERATION_LOADER_DOT_IDLE_COLOR } from '../../src/config';

describe('loaderDotIndex', () => {
  it('advances one index per step, wrapping at 3', () => {
    expect(loaderDotIndex(0, 150, 3)).toBe(0);
    expect(loaderDotIndex(160, 150, 3)).toBe(1);
    expect(loaderDotIndex(310, 150, 3)).toBe(2);
    expect(loaderDotIndex(460, 150, 3)).toBe(0); // wrap
  });
  it('returns 0 when stepMs or count is non-positive (guard)', () => {
    expect(loaderDotIndex(100, 0, 3)).toBe(0);
    expect(loaderDotIndex(100, 150, 0)).toBe(0);
  });
});
describe('dotColors', () => {
  it('colours exactly the active index AI-pink, the rest idle', () => {
    expect(dotColors(1, 3)).toEqual([
      GENERATION_LOADER_DOT_IDLE_COLOR,
      GENERATION_LOADER_DOT_ACTIVE_COLOR,
      GENERATION_LOADER_DOT_IDLE_COLOR,
    ]);
  });
});
