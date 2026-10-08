import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  source,
  fixture,
  drain,
  full,
  compare,
} from './_fixedFreeGeometryFixture';

// Explicit seed and run count preserve the gated differential reproduction.
describe('fixed FREE parent barrier full-output oracle', () => {
  it('matches FULL output for varied fixed FREE basis and authored XY', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -60, max: 60 }),
        fc.integer({ min: -30, max: 30 }),
        fc.integer({ min: -900, max: 900 }),
        fc.integer({ min: -900, max: 900 }),
        (rotation, skew, x, y) => {
          const seed = source('rect', 'free', rotation, skew),
            a = fixture(seed),
            b = fixture(seed);
          try {
            for (const o of [a, b])
              o.graph.updateComponent('c', 'transform', { x, y });
            a.system.update(drain(a.graph));
            const expected = full(b);
            expect(expected.patches.size).toBe(0);
            compare(a, b);
            expect(a.system.takeFrameStats().passes).toBe(0);
          } finally {
            a.close();
            b.close();
          }
        },
      ),
      { seed: 73125, numRuns: 40 },
    );
  });
});
