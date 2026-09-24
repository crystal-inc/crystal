import { describe, expect, it } from 'vitest';
import {
  MAX_TEXT_LINES,
  normalizeTextMaxLines,
} from '../../../src/nodes/text/maxLines';

describe('normalizeTextMaxLines', () => {
  it('keeps the boundary and clamps values above the canonical limit', () => {
    expect(normalizeTextMaxLines(MAX_TEXT_LINES)).toBe(MAX_TEXT_LINES);
    expect(normalizeTextMaxLines(MAX_TEXT_LINES + 1)).toBe(MAX_TEXT_LINES);
    expect(normalizeTextMaxLines(2 ** 31)).toBe(MAX_TEXT_LINES);
  });

  it('normalizes finite positive fractions and rejects invalid values', () => {
    expect(normalizeTextMaxLines(3.9)).toBe(3);
    expect(normalizeTextMaxLines(0)).toBeNull();
    expect(normalizeTextMaxLines(Number.NaN)).toBeNull();
    expect(normalizeTextMaxLines(Number.POSITIVE_INFINITY)).toBeNull();
    expect(normalizeTextMaxLines('3')).toBeNull();
  });
});
