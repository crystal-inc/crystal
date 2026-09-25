import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';

import { parseCandidateOperations } from '../../../../src/operations/candidate/candidateOperation';

const coordinate = fc
  .integer({ min: -80_000, max: 80_000 })
  .map((value) => value / 8);
const extent = fc.integer({ min: 0, max: 80_000 }).map((value) => value / 8);
const rotation = fc
  .integer({ min: -1_440, max: 1_440 })
  .map((value) => value / 8);

it.prop([
  fc
    .record({
      x: coordinate,
      y: coordinate,
      width: extent,
      height: extent,
      rotation,
    })
    .map((transform) => ({ ...transform })),
])(
  'bounded fractional Flex transforms round-trip with their precision authority',
  (transform) => {
    const operation = {
      kind: 'updateComponent' as const,
      nodeId: 'flex-child',
      patch: {
        component: 'transform' as const,
        value: transform,
        preserveFractionalTransform: true as const,
      },
    };

    expect(parseCandidateOperations([operation])).toEqual([operation]);
  },
);
