import { expect } from 'vitest';

export interface ScalarPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * TRN-SCALE-002's measured fixture. Its children touch opposite corners in the
 * group's local frame but leave a lopsided world AABB once the group turns.
 */
export const ROTATED_GROUP_SCALE_FIXTURE = {
  group: {
    x: 1400,
    y: 2500,
    width: 380,
    height: 300,
    rotation: 37,
  },
  children: [
    { x: 0, y: 0, width: 90, height: 50 },
    { x: 310, y: 170, width: 70, height: 130 },
  ],
  factor: 1.4,
  tolerance: {
    exactPoint: 1e-9,
    livePoint: 0.75,
    committedPoint: 1,
    minimumAabbCentreSeparation: 5,
  },
} as const;

/** Independent oracle: plain scalar trig, never production geometry helpers. */
export function fixturePoint(local: ScalarPoint): ScalarPoint {
  const { group } = ROTATED_GROUP_SCALE_FIXTURE;
  const radians = (group.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const centre = {
    x: group.x + group.width / 2,
    y: group.y + group.height / 2,
  };
  const dx = local.x - group.width / 2;
  const dy = local.y - group.height / 2;
  return {
    x: centre.x + dx * cos - dy * sin,
    y: centre.y + dx * sin + dy * cos,
  };
}

export function scaleAbout(
  point: ScalarPoint,
  fixed: ScalarPoint,
): ScalarPoint {
  const { factor } = ROTATED_GROUP_SCALE_FIXTURE;
  return {
    x: fixed.x + factor * (point.x - fixed.x),
    y: fixed.y + factor * (point.y - fixed.y),
  };
}

export function fixtureChildCorners(): ScalarPoint[][] {
  return ROTATED_GROUP_SCALE_FIXTURE.children.map((child) => [
    fixturePoint({ x: child.x, y: child.y }),
    fixturePoint({ x: child.x + child.width, y: child.y }),
    fixturePoint({ x: child.x + child.width, y: child.y + child.height }),
    fixturePoint({ x: child.x, y: child.y + child.height }),
  ]);
}

export function pointSetCentre(points: readonly ScalarPoint[]): ScalarPoint {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
}

export function expectPointWithin(
  received: ScalarPoint,
  expected: ScalarPoint,
  tolerance: number = ROTATED_GROUP_SCALE_FIXTURE.tolerance.committedPoint,
): void {
  expect(Math.abs(received.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(received.y - expected.y)).toBeLessThanOrEqual(tolerance);
}
