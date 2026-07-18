import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';

import { allocateDuplicateGroupPrefix } from '../../src/variables/pathAllocation';

describe('allocateDuplicateGroupPrefix', () => {
  it('indexes 100k occupied suffixes once and uses O(1) occupancy checks', () => {
    const paths = Array.from({ length: 100_000 }, (_, index) => {
      const suffix = index === 0 ? '' : `-${index + 1}`;
      return `group-copy${suffix}.value`;
    });

    expect(allocateDuplicateGroupPrefix(paths, 'group')).toEqual({
      prefix: 'group-copy-100001',
      pathsVisited: 100_000,
      candidateChecks: 100_001,
    });
  });

  it.prop([
    fc.uniqueArray(fc.integer({ min: 1, max: 100 }), { maxLength: 100 }),
    fc.string({ minLength: 1, maxLength: 20 }),
  ])('returns the smallest unoccupied canonical suffix', (occupied, prefix) => {
    const paths = occupied.map((suffix) =>
      suffix === 1 ? `${prefix}-copy.child` : `${prefix}-copy-${suffix}.child`,
    );
    const expectedSuffix = Array.from({ length: 101 }, (_, index) => index + 1).find(
      (suffix) => !occupied.includes(suffix),
    )!;

    const result = allocateDuplicateGroupPrefix(paths, prefix);
    expect(result.prefix).toBe(
      expectedSuffix === 1 ? `${prefix}-copy` : `${prefix}-copy-${expectedSuffix}`,
    );
    expect(result.pathsVisited).toBe(paths.length);
    expect(result.candidateChecks).toBe(expectedSuffix);
  });
});
