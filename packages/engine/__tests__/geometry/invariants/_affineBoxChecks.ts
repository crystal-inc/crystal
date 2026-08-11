import { expect } from 'vitest';
import type { Point } from '../../../src/geometry';
import type { TransformComponent } from '../../../src/nodes/types';

export function expectPointsClose(
  got: readonly Point[],
  want: readonly Point[],
  digits: number,
): void {
  expect(got).toHaveLength(want.length);
  for (let index = 0; index < got.length; index += 1) {
    expect(got[index]!.x).toBeCloseTo(want[index]!.x, digits);
    expect(got[index]!.y).toBeCloseTo(want[index]!.y, digits);
  }
}

export function localCorners(
  transform: Pick<TransformComponent, 'width' | 'height'>,
): Point[] {
  return [
    { x: 0, y: 0 },
    { x: transform.width, y: 0 },
    { x: transform.width, y: transform.height },
    { x: 0, y: transform.height },
  ];
}
