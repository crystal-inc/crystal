import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocateDuplicateGroupPrefix } from '../../../src/tokens/pathAllocation';

describe('allocateDuplicateGroupPrefix invariants', () => {
  it('returns the smallest unoccupied canonical suffix', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 100 }), { maxLength: 100 }),
        fc.string({ minLength: 1, maxLength: 20 }),
        (occupied, prefix) => {
          const paths = occupied.map((suffix) =>
            suffix === 1
              ? `${prefix}-copy.child`
              : `${prefix}-copy-${suffix}.child`,
          );
          const expectedSuffix = Array.from(
            { length: 101 },
            (_, index) => index + 1,
          ).find((suffix) => !occupied.includes(suffix))!;

          const result = allocateDuplicateGroupPrefix(paths, prefix);
          expect(result.prefix).toBe(
            expectedSuffix === 1
              ? `${prefix}-copy`
              : `${prefix}-copy-${expectedSuffix}`,
          );
          expect(result.pathsVisited).toBe(paths.length);
          expect(result.candidateChecks).toBe(expectedSuffix);
        },
      ),
    );
  });
});
