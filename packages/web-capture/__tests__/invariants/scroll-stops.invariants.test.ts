import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { captureScrollStops } from '../../src/pipeline/scroll-regions';

describe('complete capture scroll range', () => {
  it.prop([
    fc.integer({ min: 0, max: 20_000 }),
    fc.integer({ min: 1, max: 4096 }),
  ])(
    'covers both ends with increasing steps no larger than one viewport',
    (extent, stride) => {
      for (const firstStop of [stride, stride / 2]) {
        const stops = [...captureScrollStops(extent, stride, firstStop)];
        expect(stops[0]).toBe(0);
        expect(stops.at(-1)).toBe(extent);
        for (let index = 1; index < stops.length; index++) {
          const distance = stops[index]! - stops[index - 1]!;
          expect(distance).toBeGreaterThan(0);
          expect(distance).toBeLessThanOrEqual(stride);
        }
      }
    },
  );
});
