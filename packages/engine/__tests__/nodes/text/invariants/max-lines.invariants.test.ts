import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';

import {
  MAX_TEXT_LINES,
  normalizeTextMaxLines,
} from '../../../../src/nodes/text/maxLines';

it.prop([
  fc.oneof(
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.constant(Number.NaN),
    fc.constant(Number.POSITIVE_INFINITY),
    fc.constant(Number.NEGATIVE_INFINITY),
  ),
])(
  'normalization is idempotent and returns null or a wire-safe line count',
  (value) => {
    const normalized = normalizeTextMaxLines(value);
    expect(normalizeTextMaxLines(normalized)).toBe(normalized);
    if (normalized !== null) {
      expect(Number.isInteger(normalized)).toBe(true);
      expect(normalized).toBeGreaterThanOrEqual(1);
      expect(normalized).toBeLessThanOrEqual(MAX_TEXT_LINES);
    }
  },
);
