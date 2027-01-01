import { describe, expect, it } from 'vitest';
import { convertPathD, parseSvg } from '../../src/svg-import';
import type { BaseNode, SubPath } from '../../src/nodes/types';

/** The point at the middle (t = 0.5) of each cubic segment of an open sub-path. */
function segmentMidpoints({ vertices }: SubPath): { x: number; y: number }[] {
  return vertices.slice(1).map((end, index) => {
    const start = vertices[index]!;
    const mid = (axis: 'x' | 'y') => {
      const from = start[axis];
      const to = end[axis];
      return (
        (from +
          3 * (from + (start.handleOut?.[axis] ?? 0)) +
          3 * (to + (end.handleIn?.[axis] ?? 0)) +
          to) /
        8
      );
    };
    return { x: mid('x'), y: mid('y') };
  });
}

describe('arcs under a mirroring transform', () => {
  // A quarter circle of radius 10 around the origin, from (10, 0) to (0, 10).
  // Sweep 1 bulges away from the origin; sweep 0 is the same quarter around (10, 10).
  const diagonal = 10 * Math.SQRT1_2;
  const arcs = [
    { sweep: 1, middle: { x: diagonal, y: diagonal } },
    { sweep: 0, middle: { x: 10 - diagonal, y: 10 - diagonal } },
  ];
  const mirrors = [
    {
      transform: 'scale(-1 1)',
      map: (x: number, y: number) => ({ x: -x, y }),
    },
    {
      transform: 'translate(0 40) scale(2 -3)',
      map: (x: number, y: number) => ({ x: 2 * x, y: 40 - 3 * y }),
    },
    {
      transform: 'matrix(0 1 1 0 5 0)',
      map: (x: number, y: number) => ({ x: y + 5, y: x }),
    },
  ];

  for (const { sweep, middle } of arcs) {
    it.each(mirrors)(
      `keeps the bulge of a sweep-${sweep} arc under $transform`,
      ({ transform, map }) => {
        const { subPaths } = convertPathD(
          `M 10 0 A 10 10 0 0 ${sweep} 0 10`,
          transform,
        );
        const [midpoint, ...rest] = segmentMidpoints(subPaths[0]!);
        expect(rest).toEqual([]);
        const expected = map(middle.x, middle.y);
        expect(midpoint!.x).toBeCloseTo(expected.x, 2);
        expect(midpoint!.y).toBeCloseTo(expected.y, 2);
      },
    );
  }
});

describe('a broken transform string', () => {
  it('imports the shape quickly, keeping the transforms before the broken one', async () => {
    const unclosed = `translate(5 5) scale(${' '.repeat(2000)}2`;
    const start = performance.now();
    const { tree } = await parseSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">
        <rect width="10" height="10" transform="${unclosed}"/>
        <rect x="20" width="10" height="10"/>
      </svg>`,
    );
    const elapsed = performance.now() - start;

    const layers = (tree as { _children?: BaseNode[] })._children ?? [];
    expect(layers.map((layer) => layer.components.transform)).toMatchObject([
      { x: 5, y: 5, width: 10, height: 10 },
      { x: 20, y: 0, width: 10, height: 10 },
    ]);
    // Takes a few milliseconds; the time used to grow with the cube of the gap.
    expect(elapsed).toBeLessThan(1000);
  });
});
