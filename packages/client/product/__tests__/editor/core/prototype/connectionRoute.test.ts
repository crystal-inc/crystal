import { describe, expect, it } from 'vitest';
import {
  connectHandlePoint,
  connectionSides,
  FAN_SPACING,
  fanOutOffsets,
  layoutConnectionRoutes,
  routeBetweenPoints,
  routeConnection,
  routeOffSurface,
} from '@/features/editor/core/prototype/connectionRoute';

const box = (x: number, y: number, width = 100, height = 50) => ({
  x,
  y,
  width,
  height,
});

describe('connectionSides', () => {
  it('reaches a screen to the right sideways, out of the right edge and into its left', () => {
    expect(connectionSides(box(0, 0), box(300, 200))).toEqual({
      start: 'right',
      end: 'left',
    });
  });
  it('mirrors for a screen to the left', () => {
    expect(connectionSides(box(300, 0), box(0, 0))).toEqual({
      start: 'left',
      end: 'right',
    });
  });
  it('goes vertically to a screen stacked above or below', () => {
    expect(connectionSides(box(0, 0), box(20, 200))).toEqual({
      start: 'bottom',
      end: 'top',
    });
    expect(connectionSides(box(0, 200), box(20, 0))).toEqual({
      start: 'top',
      end: 'bottom',
    });
  });
  it('loops out and back on the right when the source sits on the target', () => {
    expect(connectionSides(box(10, 10, 20, 20), box(0, 0, 400, 400))).toEqual({
      start: 'right',
      end: 'right',
    });
  });
});

describe('routeConnection', () => {
  it('runs from the source edge midpoint to the target edge midpoint', () => {
    const route = routeConnection(box(0, 0), box(300, 100));
    expect(route.start).toEqual({ x: 100, y: 25 });
    expect(route.end).toEqual({ x: 300, y: 125 });
    expect(route.path.startsWith('M 100 25 C ')).toBe(true);
    expect(route.path.endsWith(', 300 125')).toBe(true);
  });

  it('leaves and enters along the edge normals', () => {
    const route = routeConnection(box(0, 0), box(300, 100));
    expect(route.c1.y).toBe(route.start.y);
    expect(route.c1.x).toBeGreaterThan(route.start.x);
    expect(route.c2.y).toBe(route.end.y);
    expect(route.c2.x).toBeLessThan(route.end.x);
  });

  it('bounds how far the curve bows out', () => {
    const near = routeConnection(box(0, 0), box(105, 0));
    const far = routeConnection(box(0, 0), box(5000, 0));
    expect(near.c1.x - near.start.x).toBe(32);
    expect(far.c1.x - far.start.x).toBe(160);
  });

  it('points the arrowhead into the target, its tip on the end', () => {
    const route = routeConnection(box(0, 0), box(300, 0));
    const points = route.arrow
      .split(' ')
      .map((pair) => pair.split(',').map(Number));
    expect(points[0]).toEqual([300, 25]);
    // The base sits before the tip, straddling the curve.
    expect(points[1]![0]).toBe(292);
    expect(points[2]![0]).toBe(292);
    expect(points[1]![1] + points[2]![1]).toBeCloseTo(50);
  });

  it('puts the midpoint between the two ends', () => {
    const route = routeConnection(box(0, 0), box(300, 0));
    expect(route.mid.x).toBeCloseTo(200);
    expect(route.mid.y).toBeCloseTo(25);
  });
});

describe('a free end', () => {
  it('is approached from the side the curve comes from', () => {
    const route = routeBetweenPoints(
      { x: 0, y: 0 },
      'right',
      { x: 400, y: 0 },
      null,
    );
    expect(route.c2.x).toBeLessThan(400);
    expect(route.end).toEqual({ x: 400, y: 0 });
  });
});

describe('connectHandlePoint', () => {
  it('sits in the middle of the right edge', () => {
    expect(connectHandlePoint(box(10, 20, 100, 40))).toEqual({ x: 110, y: 40 });
  });
});

describe('routeOffSurface', () => {
  it('skips a curve wholly beyond one edge and keeps one crossing the surface', () => {
    expect(
      routeOffSurface(routeConnection(box(-900, 0), box(-500, 0)), 800, 600),
    ).toBe(true);
    expect(
      routeOffSurface(routeConnection(box(-300, 0), box(500, 0)), 800, 600),
    ).toBe(false);
  });
});

describe('fanOutOffsets', () => {
  it('centres FAN_SPACING-apart landings on the edge', () => {
    expect(fanOutOffsets(1, 400)).toEqual([0]);
    expect(fanOutOffsets(3, 400)).toEqual([-FAN_SPACING, 0, FAN_SPACING]);
    expect(fanOutOffsets(2, 400)).toEqual([-FAN_SPACING / 2, FAN_SPACING / 2]);
  });
  it('packs them closer on an edge too short to hold them', () => {
    const offsets = fanOutOffsets(4, 20);
    expect(offsets[1]! - offsets[0]!).toBe(4);
    expect(Math.max(...offsets.map(Math.abs))).toBeLessThan(10);
  });
});

describe('layoutConnectionRoutes', () => {
  it('fans connections into one edge of one screen, in the order of their sources', () => {
    const target = box(400, 0, 300, 400);
    const routes = layoutConnectionRoutes([
      { key: 'low', source: box(0, 300, 100, 20), target, targetId: 't' },
      { key: 'high', source: box(0, 0, 100, 20), target, targetId: 't' },
      { key: 'mid', source: box(0, 150, 100, 20), target, targetId: 't' },
    ]);
    expect(routes.get('high')!.end).toEqual({ x: 400, y: 200 - FAN_SPACING });
    expect(routes.get('mid')!.end).toEqual({ x: 400, y: 200 });
    expect(routes.get('low')!.end).toEqual({ x: 400, y: 200 + FAN_SPACING });
  });
  it('lands alone on the midpoint, and fans each edge and screen separately', () => {
    const routes = layoutConnectionRoutes([
      {
        key: 'a',
        source: box(0, 0),
        target: box(400, 0, 300, 400),
        targetId: 't',
      },
      {
        key: 'b',
        source: box(450, 900),
        target: box(400, 0, 300, 400),
        targetId: 't',
      },
      {
        key: 'c',
        source: box(0, 0),
        target: box(400, 500, 300, 400),
        targetId: 'u',
      },
    ]);
    // `b` sits below `t`, so it enters by the bottom edge, alone.
    expect(routes.get('a')!.end).toEqual({ x: 400, y: 200 });
    expect(routes.get('b')!.endSide).toBe('bottom');
    expect(routes.get('b')!.end).toEqual({ x: 550, y: 400 });
    expect(routes.get('c')!.end).toEqual({ x: 400, y: 700 });
  });
});
