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

describe('graphemeBoundaries — additional cases', () => {
  it('flag emoji (regional indicator pair) = single grapheme', () => {
    const boundaries = graphemeBoundaries('🇵🇱');
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toBe(0);
  });

  it('keycap sequence = single grapheme', () => {
    // 1 + U+FE0F + U+20E3 → "1️⃣"
    const boundaries = graphemeBoundaries('1\uFE0F\u20E3');
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toBe(0);
  });

  it('skin-tone modifier attaches to base emoji as single grapheme', () => {
    const boundaries = graphemeBoundaries('👋🏽');
    expect(boundaries).toHaveLength(1);
  });

  it('combining acute on multiple bases produces one grapheme per base', () => {
    // "café" with combining acute on 'e' has 4 graphemes.
    const boundaries = graphemeBoundaries('cafe\u0301');
    expect(boundaries).toHaveLength(4);
  });

  it('all boundary offsets are valid array indices into the text', () => {
    const text = 'a😀b🇵🇱c';
    const boundaries = graphemeBoundaries(text);
    for (const b of boundaries) {
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(text.length);
    }
  });

  it('long ASCII text (200 chars) has one boundary per char', () => {
    const text = 'a'.repeat(200);
    expect(graphemeBoundaries(text)).toHaveLength(200);
  });

  it('whitespace-only text counts each whitespace character', () => {
    expect(graphemeBoundaries('   ')).toEqual([0, 1, 2]);
  });

  it('first boundary of any non-empty string is always 0', () => {
    const samples = ['x', 'hello', '😀', 'a\u0301b', '   '];
    for (const s of samples) {
      const b = graphemeBoundaries(s);
      expect(b[0]).toBe(0);
    }
  });
});
