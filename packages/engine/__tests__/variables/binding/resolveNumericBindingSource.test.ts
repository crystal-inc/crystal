import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveNumericBindingSource } from '../../../src/variables/binding/resolveNumericBindingSource';

const WIDTH = { kind: 'transform', field: 'width' } as const;

describe('resolveNumericBindingSource', () => {
  it('unitless finite numbers resolve without retaining redundant source metadata', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (value) => {
        expect(
          resolveNumericBindingSource(WIDTH, String(value), new Map(), 16),
        ).toEqual({ value, source: null });
      }),
    );
  });

  it('resolves an advanced unit while preserving the authored source', () => {
    expect(
      resolveNumericBindingSource(WIDTH, '12.5rem', new Map(), 16),
    ).toEqual({ value: 200, source: '12.5rem' });
  });

  it('fails closed for invalid or unresolved sources', () => {
    expect(
      resolveNumericBindingSource(WIDTH, 'nope', new Map(), 16),
    ).toBeNull();
    expect(
      resolveNumericBindingSource(WIDTH, '{missing}', new Map(), 16),
    ).toBeNull();
  });
});
