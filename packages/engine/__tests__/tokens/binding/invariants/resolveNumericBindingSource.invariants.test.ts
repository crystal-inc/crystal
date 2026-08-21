import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveNumericBindingSource } from '../../../../src/tokens/binding/resolveNumericBindingSource';

const WIDTH = { kind: 'transform', field: 'width' } as const;

describe('resolveNumericBindingSource invariants', () => {
  it('drops redundant source metadata for every finite integer literal', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (value) => {
        expect(
          resolveNumericBindingSource(WIDTH, String(value), new Map(), 16),
        ).toEqual({ value, source: null });
      }),
    );
  });
});
