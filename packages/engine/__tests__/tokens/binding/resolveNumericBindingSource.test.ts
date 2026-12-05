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
  ])(
    'measures %s against the base font size it was handed',
    (source, value) => {
      // Both literal narrowing and expression evaluation need the caller's base.
      // Using the default base in evaluation would give 32 for `1rem * 2`.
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
