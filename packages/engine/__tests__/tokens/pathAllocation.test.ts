import { describe, expect, it } from 'vitest';

import { allocateDuplicateGroupPrefix } from '../../src/tokens/pathAllocation';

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
});
