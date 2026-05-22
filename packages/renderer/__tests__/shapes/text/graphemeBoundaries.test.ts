import { describe, it, expect } from 'vitest';
import { graphemeBoundaries } from '../../../src/shapes/text/graphemeBoundaries';

describe('graphemeBoundaries', () => {
  it('returns one boundary per char for ASCII', () => {
    expect(graphemeBoundaries('hello')).toEqual([0, 1, 2, 3, 4]);
  });

  it('returns empty array for empty string', () => {
    expect(graphemeBoundaries('')).toEqual([]);
  });

  it('treats surrogate-pair emoji as single grapheme', () => {
    const boundaries = graphemeBoundaries('😀');
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toBe(0);
  });

  it('treats ZWJ family emoji as single grapheme', () => {
    const boundaries = graphemeBoundaries('👨‍👩‍👧');
    expect(boundaries).toHaveLength(1);
  });

  it('treats combining mark as same grapheme as base', () => {
    const boundaries = graphemeBoundaries('e\u0301');
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toBe(0);
  });

  it('mixed ASCII + emoji returns one boundary per perceived char', () => {
    expect(graphemeBoundaries('a😀b')).toEqual([0, 1, 3]);
  });
});
