import { describe, expect, it } from 'vitest';
import { computeEqualSpacing } from '../../src/snapping/computeEqualSpacing';
import { computeSnap } from '../../src/snapping/computeSnap';
import { SnapTargetIndex } from '../../src/snapping/SnapTargetIndex';
import type { SnapConstraints, SnapTarget } from '../../src/snapping/types';

const target = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
): SnapTarget => ({ id, kind: 'object', bounds: { x, y, width, height } });

// A row: `a` ends at 40, `b` starts at 100. A 20-wide box is centred at x = 60.
const row = [target('a', 0, 0, 40, 40), target('b', 100, 0, 40, 40)];
const MOVE: SnapConstraints = { equalSpacing: true };

const indexed: typeof computeSnap = (bounds, targets, threshold, constraints) =>
  new SnapTargetIndex(targets).compute(bounds, threshold, constraints);

describe.each([
  ['indexed', indexed],
  ['scanned', computeSnap],
] as const)('snapping a move to equal spacing (%s)', (_, snap) => {
  it.each([
    { name: 'within reach', x: 55, threshold: 6, expected: 60 },
    { name: 'out of reach', x: 52, threshold: 6, expected: 52 },
    {
      name: 'without a neighbour after it',
      x: 55,
      threshold: 6,
      expected: 55,
      only: [row[0]!],
    },
  ])('$name', ({ x, threshold, expected, only }) => {
    const box = { x, y: 10, width: 20, height: 20 };
    const result = snap(box, only ?? row, threshold, MOVE);
    expect(result.x).toBe(expected);
    // An equal gap draws no alignment guide; its marks are measured instead.
    expect(result.guides.filter((g) => g.axis === 'x')).toEqual([]);
    if (expected === 60)
      expect(
        computeEqualSpacing({ ...box, x: result.x }, row).map(
          (m) => m.distance,
        ),
      ).toEqual([20, 20]);
  });

  it('is asked for only by a move, on the axes it may move along', () => {
    const box = { x: 55, y: 10, width: 20, height: 20 };
    for (const constraints of [
      undefined,
      { equalSpacing: true, allowedAxes: ['y'] },
      {
        equalSpacing: true,
        freeEdges: { left: true, right: true, top: true, bottom: true },
      },
    ] satisfies (SnapConstraints | undefined)[])
      expect(snap(box, row, 6, constraints).x).toBe(55);
  });

  it('lets an aligned edge at the same distance win, with its guide', () => {
    // From x = 59, `c`'s left edge at 58 is as near as the centred x = 60.
    const aligned = [...row, target('c', 58, 60, 10, 10)];
    const result = snap(
      { x: 59, y: 10, width: 20, height: 20 },
      [...aligned],
      1,
      MOVE,
    );
    expect(result.x).toBe(58);
    expect(
      result.guides.filter((g) => g.axis === 'x').map((g) => g.sourceId),
    ).toContain('c');
  });

  it('does not centre between the edges of a sibling the box overlaps', () => {
    // `wide` overlaps the box from the left without enclosing it.
    const box = { x: 30, y: 10, width: 20, height: 20 };
    const result = snap(
      box,
      [target('wide', 0, 0, 40, 40), target('b', 100, 0, 40, 40)],
      20,
      MOVE,
    );
    expect(result.x).toBe(30);
  });

  it('does not centre a box that a snap on the other axis gives a nearer neighbour', () => {
    // Centred between `a` and `b` is x = 65, three units away. The y snap to
    // `near`'s bottom then puts `near` beside the box, nearer than `a`, so
    // the landed box is not centred and nothing would show why it moved.
    const result = snap(
      { x: 62, y: -1, width: 50, height: 30 },
      [
        target('a', 0, -20, 40, 60),
        target('b', 140, -20, 40, 60),
        target('near', 45, -30, 5, 26),
      ],
      5,
      MOVE,
    );
    expect({ x: result.x, y: result.y }).toEqual({ x: 62, y: -4 });
  });

  it.each([
    // Centred at x = 40.4: two 0.4 gaps, under the half-unit mark tolerance.
    {
      name: 'a gap under the tolerance',
      x: 40.5,
      b: 60.8,
      written: 40.4,
      error: 0,
    },
    // Centred at x = 41.5, written at 42: gaps of 2 and 1, the tolerance
    // widened to 1.5 by the half-unit write.
    { name: 'a rounded write', x: 41.8, b: 63, written: 42, error: 0.5 },
  ])(
    'marks the equal gaps it snapped to, after $name',
    ({ x, b, written, error }) => {
      const targets = [target('a', 0, 0, 40, 40), target('b', b, 0, 40, 40)];
      const box = { x, y: 10, width: 20, height: 20 };
      const index = new SnapTargetIndex(targets);
      const snapped = snap(box, targets, 1, MOVE);
      expect(snapped.x).toBeCloseTo(written - error);
      // What `DragSnapSession.equalSpacing` measures the drawn box with.
      const marks = index.equalSpacing(
        { ...box, x: written, y: snapped.y },
        { x: 0.5 + 2 * error, y: 0.5 },
      );
      expect(marks.map((m) => m.targetId).sort()).toEqual(['a', 'b']);
    },
  );
});
