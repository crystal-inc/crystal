import { describe, expect, it } from 'vitest';
import { IDENTITY_AFFINE, mapAffinePoint } from '../../src/geometry';
import { resizeScope } from '../../src/selection/resizeScope';

const recordedBox = {
  width: 639,
  height: 333,
  boxToParent: IDENTITY_AFFINE,
};

describe('uniform resize follows the pointer continuously', () => {
  it('does not jump when horizontal growth and vertical shrink exchange dominance', () => {
    // Adjacent pointer samples from the reproduced gesture, before rounding.
    const drags = [
      { x: -184.48748788450894, y: 100.63289115267344 },
      { x: -188.43315272633208, y: 96.68722631084984 },
    ];
    const corners = drags.map((delta) =>
      mapAffinePoint(
        resizeScope({
          handle: 'nw',
          delta,
          anchor: 'opposite',
          coupling: 'uniform',
          box: recordedBox,
        }),
        { x: 0, y: 0 },
      ),
    );
    const travel = Math.hypot(
      drags[1]!.x - drags[0]!.x,
      drags[1]!.y - drags[0]!.y,
    );
    expect(
      Math.hypot(corners[1]!.x - corners[0]!.x, corners[1]!.y - corners[0]!.y),
    ).toBeLessThanOrEqual(travel + 1e-9);
  });

  it('ignores motion perpendicular to the aspect-ratio diagonal', () => {
    const box = { width: 400, height: 300, boxToParent: IDENTITY_AFFINE };
    const matrix = resizeScope({
      handle: 'se',
      delta: { x: 30, y: -40 },
      anchor: 'opposite',
      coupling: 'uniform',
      box,
    });
    expect(mapAffinePoint(matrix, { x: 400, y: 300 })).toEqual({
      x: 400,
      y: 300,
    });
  });
});

it.each([
  ['n', 0, -1],
  ['ne', 1, -1],
  ['e', 1, 0],
  ['se', 1, 1],
  ['s', 0, 1],
  ['sw', -1, 1],
  ['w', -1, 0],
  ['nw', -1, -1],
] as const)(
  'uniform %s preserves its anchor while growing and crossing it',
  (handle, dx, dy) => {
    const width = 400;
    const height = 300;
    for (const anchor of ['opposite', 'center'] as const) {
      const fixed =
        anchor === 'center'
          ? { x: 200, y: 150 }
          : {
              x: dx < 0 ? width : dx > 0 ? 0 : width / 2,
              y: dy < 0 ? height : dy > 0 ? 0 : height / 2,
            };
      for (const factor of [2, 0.5, -0.5]) {
        const reach = anchor === 'center' ? 2 : 1;
        const matrix = resizeScope({
          handle,
          anchor,
          coupling: 'uniform',
          box: { width, height, boxToParent: IDENTITY_AFFINE },
          delta: {
            x: (dx * width * (factor - 1)) / reach,
            y: (dy * height * (factor - 1)) / reach,
          },
        });
        const held = mapAffinePoint(matrix, fixed);
        expect(held.x).toBeCloseTo(fixed.x, 9);
        expect(held.y).toBeCloseTo(fixed.y, 9);
        const point = mapAffinePoint(matrix, {
          x: fixed.x + 100,
          y: fixed.y + 50,
        });
        expect(point.x).toBeCloseTo(fixed.x + factor * 100, 9);
        expect(point.y).toBeCloseTo(fixed.y + factor * 50, 9);
      }
    }
  },
);

it.each([
  [0, 100, 900, 50, 0, 150],
  [100, 0, 50, 900, 150, 0],
  [0, 0, 900, 900, 0, 0],
])(
  'uniform resize of %sx%s stays finite with no invented extent',
  (width, height, x, y, expectedX, expectedY) => {
    const matrix = resizeScope({
      handle: 'se',
      anchor: 'opposite',
      coupling: 'uniform',
      box: { width, height, boxToParent: IDENTITY_AFFINE },
      delta: { x, y },
    });
    expect(mapAffinePoint(matrix, { x: width, y: height })).toEqual({
      x: expectedX,
      y: expectedY,
    });
  },
);
