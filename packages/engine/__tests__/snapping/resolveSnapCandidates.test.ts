import { describe, expect, it } from 'vitest';
import * as snapping from '../../src/snapping';
import type { Bounds } from '../../src/geometry';
import type { SnapTarget } from '../../src/snapping';

const frame: SnapTarget = {
  id: 'frame',
  kind: 'frame',
  bounds: { x: 0, y: 0, width: 100, height: 100 },
};
const edge: SnapTarget = {
  id: 'edge',
  kind: 'object',
  bounds: { x: 3, y: 100, width: 50, height: 50 },
};
const point = (x: number, y: number): Bounds => ({ x, y, width: 0, height: 0 });

describe('shared snap target selection', () => {
  it('prefers a frame corner over a closer ordinary edge', () => {
    expect(snapping.computeSnap(point(4, 4), [edge, frame], 5)).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(
      new snapping.SnapTargetIndex([edge, frame]).compute(point(4, 4), 5),
    ).toMatchObject({ x: 0, y: 0 });
  });
  it('qualifies a corner on both inclusive axis boundaries', () => {
    expect(
      snapping.resolveSnapCandidates(point(5, 5), [edge, frame], 5).corner
        ?.sourceId,
    ).toBe('frame');
    expect(
      snapping.resolveSnapCandidates(point(6, 4), [edge, frame], 5).corner,
    ).toBeNull();
  });
  it('uses stable ids to resolve equally close targets', () => {
    const a = { ...frame, id: 'a' };
    const b = { ...frame, id: 'b' };
    for (const targets of [
      [a, b],
      [b, a],
    ]) {
      expect(
        snapping.resolveSnapCandidates(point(4, 4), targets, 5).corner
          ?.sourceId,
      ).toBe('a');
    }
  });
  it('does not move a forbidden axis to reach a corner', () => {
    const constraints = { allowedAxes: ['x'] as const };
    expect(
      snapping.computeSnap(point(4, 4), [edge, frame], 5, constraints),
    ).toMatchObject({ x: 3, y: 4 });
    expect(
      new snapping.SnapTargetIndex([edge, frame]).compute(
        point(4, 4),
        5,
        constraints,
      ),
    ).toMatchObject({ x: 3, y: 4 });
  });
  it('leaves an edge resize one-dimensional', () => {
    const result = snapping.computeResizeSnap(
      { x: 20, y: 4, width: 76, height: 40 },
      { left: false, right: true, top: false, bottom: false },
      [frame],
      5,
    );
    expect(result.bounds).toEqual({ x: 20, y: 4, width: 80, height: 40 });
    expect(result.guides.every((g) => g.axis === 'x')).toBe(true);
  });
  it('keeps a prioritized corner as the active feature during centered resize', () => {
    const other: SnapTarget = {
      id: 'a',
      kind: 'object',
      bounds: { x: 54, y: 54, width: 200, height: 200 },
    };
    const result = snapping.computeResizeSnap(
      { x: 50, y: 50, width: 46, height: 46 },
      { left: true, right: true, top: true, bottom: true },
      [other, frame],
      5,
    );
    expect(result.bounds).toEqual({ x: 46, y: 46, width: 54, height: 54 });
  });
  it('agrees between indexed and direct solvers independently of input order', () => {
    for (const targets of [
      [edge, frame],
      [frame, edge],
    ]) {
      for (const p of [
        point(4, 4),
        point(6, 4),
        point(50, 52),
        point(95, 96),
      ]) {
        expect(new snapping.SnapTargetIndex(targets).compute(p, 5)).toEqual(
          snapping.computeSnap(p, targets, 5),
        );
      }
    }
  });
});

describe('equal spacing on the prepared snap index', () => {
  it('does not show equal gaps across a touching edge tied with an unrelated edge', () => {
    const bounds = { x: 40, y: 40, width: 20, height: 20 };
    const targets: SnapTarget[] = [
      frame,
      {
        kind: 'object',
        id: 'elsewhere',
        bounds: { x: 40, y: 20, width: 10, height: 10 },
      },
      {
        kind: 'object',
        id: 'farther',
        bounds: { x: 10, y: 46, width: 20, height: 5 },
      },
      {
        kind: 'object',
        id: 'right',
        bounds: { x: 70, y: 46, width: 20, height: 5 },
      },
      {
        kind: 'object',
        id: 'touching',
        bounds: { x: 0, y: 46, width: 40, height: 5 },
      },
    ];
    expect(new snapping.SnapTargetIndex(targets).equalSpacing(bounds)).toEqual(
      snapping.computeEqualSpacing(bounds, targets),
    );
  });
  it('uses the nearest overlapping edges, including a parent, without matching centres', () => {
    const bounds = { x: 40, y: 40, width: 20, height: 20 };
    const targets: SnapTarget[] = [
      frame,
      ...[
        [0, 35],
        [70, 35],
        [8, 0],
        [40, 0],
        [40, 70],
      ].map(([x, y], id) => ({
        id: String(id),
        kind: 'object' as const,
        bounds: { x: x!, y: y!, width: 30, height: 30 },
      })),
    ];
    for (const offset of [0, 5, -5, 0.2]) {
      const moving = { ...bounds, x: 40 + offset, y: 40 + offset };
      expect(
        new snapping.SnapTargetIndex(targets).equalSpacing(moving),
      ).toEqual(snapping.computeEqualSpacing(moving, targets));
    }
    expect(
      new snapping.SnapTargetIndex([frame]).equalSpacing(bounds),
    ).toHaveLength(4);
  });
});
