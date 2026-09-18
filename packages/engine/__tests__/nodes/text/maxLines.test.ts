import fc from 'fast-check';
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

  it('is idempotent and always returns null or a wire-safe line count', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.double({ noNaN: true, noDefaultInfinity: true }),
          fc.constant(Number.NaN),
          fc.constant(Number.POSITIVE_INFINITY),
          fc.constant(Number.NEGATIVE_INFINITY),
        ),
        (value) => {
          const normalized = normalizeTextMaxLines(value);
          expect(normalizeTextMaxLines(normalized)).toBe(normalized);
          if (normalized !== null) {
            expect(Number.isInteger(normalized)).toBe(true);
            expect(normalized).toBeGreaterThanOrEqual(1);
            expect(normalized).toBeLessThanOrEqual(MAX_TEXT_LINES);
          }
        },
      ),
    );
  });
});
