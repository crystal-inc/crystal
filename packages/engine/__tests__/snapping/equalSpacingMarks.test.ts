import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';
import * as snapping from '../../src/snapping';
import type { Bounds } from '../../src/geometry';
import type { SnapTarget } from '../../src/snapping';

const box = (id: string, x: number, y = 0, size = 20): SnapTarget => ({
  id,
  kind: 'object',
  bounds: { x, y, width: size, height: size },
});

describe('equal spacing tolerance', () => {
  it.each([
    [0.1, 0.5],
    [1, 0.5],
    [2, 0.25],
    [8, 0.0625],
  ])(
    'is half a screen pixel, at most half a unit, at scale %s',
    (scale, want) => {
      expect(snapping.getEqualSpacingTolerance({ x: 0, y: 0, scale })).toBe(
        want,
      );
    },
  );

  it('marks gaps the zoom cannot tell apart, and no others', () => {
    // Left gap 20, right gap 20.4.
    const index = new snapping.SnapTargetIndex([
      box('left', 0),
      box('right', 80.4),
    ]);
    const moving: Bounds = { x: 40, y: 0, width: 20, height: 20 };
    const at = (scale: number) =>
      index.equalSpacing(
        moving,
        snapping.getEqualSpacingTolerance({ x: 0, y: 0, scale }),
      );
    expect(at(1).map(({ targetId }) => targetId)).toEqual(['left', 'right']);
    expect(at(0.25)).toHaveLength(2);
    expect(at(4)).toEqual([]);
  });

  it('marks exactly equal gaps at every zoom', () => {
    const index = new snapping.SnapTargetIndex([
      box('left', 0),
      box('right', 80),
    ]);
    const moving: Bounds = { x: 40, y: 0, width: 20, height: 20 };
    for (const scale of [0.05, 1, 64]) {
      expect(
        index.equalSpacing(
          moving,
          snapping.getEqualSpacingTolerance({ x: 0, y: 0, scale }),
        ),
      ).toMatchObject([
        { targetId: 'left', distance: 20 },
        { targetId: 'right', distance: 20 },
      ]);
    }
  });
});

describe('equal spacing against turned layers', () => {
  it('measures a turned neighbour to the box it is drawn in', () => {
    const graph = createStandaloneSceneGraph();
    const add = (id: string, x: number, rotation = 0) =>
      graph.addNode({
        ...createNode('rect', {
          transform: { x, y: 0, width: 40, height: 40, rotation },
        }),
        id,
      });
    add('left', 0);
    // 40 × 40 turned 45° about its centre (220, 20): drawn from 220 - 20√2.
    add('turned', 200, 45);
    const targets = ['left', 'turned'].map((id) =>
      snapping.getSnapTarget(graph, id)!,
    );
    const turnedLeft = targets[1]!.bounds.x;
    expect(turnedLeft).toBeCloseTo(220 - 20 * Math.SQRT2);
    // A 40-wide box centred between the drawn edges.
    const x = (40 + turnedLeft - 40) / 2;
    const marks = new snapping.SnapTargetIndex(targets).equalSpacing({
      x,
      y: 0,
      width: 40,
      height: 40,
    });
    expect(marks).toHaveLength(2);
    expect(marks[0]!.distance).toBeCloseTo(marks[1]!.distance);
    expect(marks[1]!.x2).toBeCloseTo(turnedLeft);
  });

  it('measures a turned moving box by its drawn bounds', () => {
    const index = new snapping.SnapTargetIndex([
      box('left', 0, 0, 40),
      box('right', 200, 0, 40),
    ]);
    // The drawn box of a 40 × 40 square turned 45° about (120, 20).
    const half = 20 * Math.SQRT2;
    const marks = index.equalSpacing({
      x: 120 - half,
      y: 20 - half,
      width: 2 * half,
      height: 2 * half,
    });
    expect(marks.map(({ distance }) => distance)).toEqual([
      80 - half,
      80 - half,
    ]);
  });
});
