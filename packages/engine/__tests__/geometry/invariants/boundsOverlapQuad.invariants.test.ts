import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { intersection } from 'polyclip-ts';
import { boundsOverlapQuad } from '../../../src/geometry';

const coordinate = fc.integer({ min: -200, max: 200 });
const axis = fc.integer({ min: -30, max: 30 });

it.prop(
  [
    coordinate,
    coordinate,
    axis,
    axis,
    axis,
    axis,
    coordinate,
    coordinate,
    fc.integer({ min: 1, max: 200 }),
    fc.integer({ min: 1, max: 200 }),
  ],
  { numRuns: 300 },
)(
  'agrees with independent polygon clipping for translated, skewed and mirrored quads',
  (x, y, ux, uy, vx, vy, bx, by, width, height) => {
    fc.pre(ux * vy - uy * vx !== 0);
    const corners = [
      { x, y },
      { x: x + ux, y: y + uy },
      { x: x + ux + vx, y: y + uy + vy },
      { x: x + vx, y: y + vy },
    ] as const;
    const ring: [number, number][] = corners.map((point) => [point.x, point.y]);
    const rectangle: [number, number][] = [
      [bx, by],
      [bx + width, by],
      [bx + width, by + height],
      [bx, by + height],
    ];
    expect(boundsOverlapQuad({ x: bx, y: by, width, height }, corners)).toBe(
      intersection([ring], [rectangle]).length > 0,
    );
  },
);
