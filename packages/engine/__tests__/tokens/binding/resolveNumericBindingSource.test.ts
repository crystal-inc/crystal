import { describe, expect, it } from 'vitest';
import { resolveNumericBindingSource } from '../../../src/tokens/binding/resolveNumericBindingSource';

const WIDTH = { kind: 'transform', field: 'width' } as const;

describe('resolveNumericBindingSource', () => {
  it('resolves an advanced unit while preserving the authored source', () => {
    expect(
      resolveNumericBindingSource(WIDTH, '12.5rem', new Map(), 16),
    ).toEqual({ value: 200, source: '12.5rem' });
  });

  it.each([
    ['1rem', 20],
    ['1rem * 2', 40],
    ['1rem + 0', 20],
  ])(
    'measures %s against the base font size it was handed',
    (source, value) => {
      // The literal and the arithmetic used to disagree: the final narrow got
      // the caller's base font size while the EVALUATION was built with the
      // hardcoded default, so `1rem` was 20 and `1rem + 0` was 16.
      expect(
        resolveNumericBindingSource(WIDTH, source, new Map(), 20)?.value,
      ).toBe(value);
    },
  );

  it('fails closed for invalid or unresolved sources', () => {
    expect(
      resolveNumericBindingSource(WIDTH, 'nope', new Map(), 16),
    ).toBeNull();
    expect(
      resolveNumericBindingSource(WIDTH, '{missing}', new Map(), 16),
    ).toBeNull();
  });
});
