import { describe, expect, it } from 'vitest';
import {
  committedConstraintSizeToken,
  markConstraintSizesCommitted,
} from '../../src/interactions/constraintCommitCoordinator';

describe('constraintCommitCoordinator', () => {
  it('isolates pending sizes by graph and consumes each marker once', () => {
    const graphA = {};
    const graphB = {};
    markConstraintSizesCommitted(
      graphA,
      new Map([['frame', { width: 200, height: 100 }]]),
    );

    expect(
      committedConstraintSizeToken(graphB, 'frame', {
        width: 200,
        height: 100,
      }),
    ).toBeUndefined();
    expect(
      committedConstraintSizeToken(graphA, 'frame', {
        width: 199,
        height: 100,
      }),
    ).toBeUndefined();
    const firstSystem = committedConstraintSizeToken(graphA, 'frame', {
      width: 200,
      height: 100,
    });
    const secondSystem = committedConstraintSizeToken(graphA, 'frame', {
      width: 200,
      height: 100,
    });
    expect(firstSystem).toBeTypeOf('number');
    expect(secondSystem).toBe(firstSystem);
  });
});
