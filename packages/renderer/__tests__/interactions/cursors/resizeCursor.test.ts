import { describe, expect, it } from 'vitest';
import type { Point } from '@repo/engine/geometry';
import {
  resizeCursorAngleRad,
  resizeCursorFor,
  resizeCursorForWorldBox,
} from '../../../src/interactions/cursors/resizeCursor';
import { resizeCursorKeyword } from '../../../src/interactions/cursors/arrowPairGlyph';
import { rotatedScreenCorners } from '../../../src/rendering/helpers/selectionGeometry';

/**
 * The axis a resize handle pulls along, and the cursor drawn along it.
 *
 * The handle used to pick its cursor by name, so a turned selection got an arrow
 * pointing somewhere its edge does not go. These pin the angle to the box the
 * user is actually looking at.
 */

const SQUARE = { x: 0, y: 0, w: 100, h: 100, rotation: 0, skew: 0 };

function cornersOf(rotation: number, skew = 0): [Point, Point, Point, Point] {
  return rotatedScreenCorners({ ...SQUARE, rotation, skew });
}

/** Normalized to `[0, 180)` — a double-ended pair has no head and no tail. */
function axisDeg(radians: number): number {
  const deg = ((radians * 180) / Math.PI) % 180;
  return deg < 0 ? deg + 180 : deg;
}

/**
 * How far apart two axes are, in degrees, ON THE HALF-TURN CIRCLE. 179° and 1°
 * are two degrees apart, not 178 — without this the comparison fails at the wrap
 * rather than on a real disagreement.
 */
function axisGapDeg(a: number, b: number): number {
  const gap = Math.abs(axisDeg(a) - axisDeg(b)) % 180;
  return Math.min(gap, 180 - gap);
}

describe('resizeCursorAngleRad', () => {
  it('gives the familiar axes on an unrotated box', () => {
    const c = cornersOf(0);
    // `n`/`s` pull vertically, `e`/`w` horizontally, corners on the diagonals.
    expect(axisDeg(resizeCursorAngleRad('n', c))).toBeCloseTo(90, 6);
    expect(axisDeg(resizeCursorAngleRad('s', c))).toBeCloseTo(90, 6);
    expect(axisDeg(resizeCursorAngleRad('e', c))).toBeCloseTo(0, 6);
    expect(axisDeg(resizeCursorAngleRad('w', c))).toBeCloseTo(0, 6);
    expect(axisDeg(resizeCursorAngleRad('se', c))).toBeCloseTo(45, 6);
    expect(axisDeg(resizeCursorAngleRad('ne', c))).toBeCloseTo(135, 6);
  });

  it('turns every axis with the box', () => {
    for (const rotation of [17, 30, 45, 63, 90, 128, 174, -22, -75]) {
      const c = cornersOf(rotation);
      const upright = cornersOf(0);
      for (const handle of ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw'] as const) {
        const expected =
          resizeCursorAngleRad(handle, upright) + (rotation * Math.PI) / 180;
        expect(axisGapDeg(resizeCursorAngleRad(handle, c), expected)).toBeCloseTo(0, 4);
      }
    }
  });

  it('puts the corners at 45°, not on the box’s own diagonal', () => {
    // A deliberate choice, and the one place this differs from "point along the
    // direction the corner travels". The diagonal of a 200 × 100 box is 26.6°;
    // following it would make a wide frame's corner cursor nearly horizontal.
    const wide = rotatedScreenCorners({ x: 0, y: 0, w: 200, h: 100, rotation: 0, skew: 0 });
    expect(axisDeg(resizeCursorAngleRad('se', wide))).toBeCloseTo(45, 6);
    expect(axisDeg(resizeCursorAngleRad('ne', wide))).toBeCloseTo(135, 6);
  });

  it('derives every axis from one measured direction, so opposites cannot disagree', () => {
    const c = cornersOf(37);
    expect(resizeCursorAngleRad('n', c)).toBeCloseTo(resizeCursorAngleRad('s', c), 12);
    expect(resizeCursorAngleRad('e', c)).toBeCloseTo(resizeCursorAngleRad('w', c), 12);
    expect(resizeCursorAngleRad('nw', c)).toBeCloseTo(resizeCursorAngleRad('se', c), 12);
    expect(resizeCursorAngleRad('ne', c)).toBeCloseTo(resizeCursorAngleRad('sw', c), 12);
  });
});

describe('resizeCursorKeyword', () => {
  it('names the platform cursor whose axis is nearest', () => {
    expect(resizeCursorKeyword(0)).toBe('ew-resize');
    expect(resizeCursorKeyword(Math.PI / 4)).toBe('nwse-resize');
    expect(resizeCursorKeyword(Math.PI / 2)).toBe('ns-resize');
    expect(resizeCursorKeyword((3 * Math.PI) / 4)).toBe('nesw-resize');
  });

  it('treats opposite directions as one axis — the pair is double-ended', () => {
    for (const deg of [0, 20, 45, 70, 90, 130, 179]) {
      const rad = (deg * Math.PI) / 180;
      expect(resizeCursorKeyword(rad + Math.PI)).toBe(resizeCursorKeyword(rad));
    }
  });

  it('rounds to the nearest octant, so it is never worse than 22.5° off', () => {
    // Just inside the ew/nwse boundary on either side.
    expect(resizeCursorKeyword((22 * Math.PI) / 180)).toBe('ew-resize');
    expect(resizeCursorKeyword((23 * Math.PI) / 180)).toBe('nwse-resize');
  });
});

describe('resizeCursorFor', () => {
  it('draws a different cursor for a handle once its box is turned', () => {
    // The whole point of the change: the old table returned `ns-resize` for `n`
    // at every one of these.
    const seen = new Set<string>();
    for (let deg = 0; deg < 180; deg += 15) seen.add(resizeCursorFor('n', cornersOf(deg)));
    expect(seen.size).toBe(12);
  });

  it('gives opposite handles of one box the same cursor', () => {
    // `n` and `s` pull along one axis, as do `e`/`w` and each diagonal pair.
    for (const rotation of [0, 23, 61, 140]) {
      const c = cornersOf(rotation);
      expect(resizeCursorFor('n', c)).toBe(resizeCursorFor('s', c));
      expect(resizeCursorFor('e', c)).toBe(resizeCursorFor('w', c));
      expect(resizeCursorFor('nw', c)).toBe(resizeCursorFor('se', c));
      expect(resizeCursorFor('ne', c)).toBe(resizeCursorFor('sw', c));
    }
  });

  it('carries the measured axis into the cursor it returns', () => {
    // A box turned 90° swaps which handles pull horizontally: `n` on the turned
    // box must draw what `e` draws on the upright one.
    expect(resizeCursorFor('n', cornersOf(90))).toBe(resizeCursorFor('e', cornersOf(0)));
  });

  it('degenerates to a usable cursor rather than a broken one', () => {
    // A collapsed box gives every axis a zero-length span, so `atan2(0, 0)` — the
    // arrow has nowhere to point, and must still be a cursor.
    const collapsed = rotatedScreenCorners({ x: 10, y: 10, w: 0, h: 0, rotation: 0, skew: 0 });
    expect(resizeCursorFor('se', collapsed)).toMatch(/^image-set\(url\("data:image\/svg\+xml,/);
  });
});

describe('resizeCursorForWorldBox', () => {
  const VIEWPORT = { x: 0, y: 0, scale: 1 };
  const worldBox = (rotation: number, skew: number) => ({
    x: 0,
    y: 0,
    width: 120,
    height: 80,
    rotation,
    skew,
  });

  it('points along the axis the drag travels, not the edge the chrome draws', () => {
    // THE defect this function exists for. `resizeScope` bounds a sheared box in
    // its rotation-only frame first, so the east handle of a 30°-sheared element
    // travels HORIZONTALLY even though the drawn right edge is tilted 30°.
    // Measuring off the drawn parallelogram put the arrow 30° out.
    // Every handle, not just the one that made the bug visible: the resize frame
    // drops the shear, so a sheared element's cursors are its unsheared ones.
    for (const handle of ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw'] as const) {
      expect(resizeCursorForWorldBox(handle, worldBox(0, 30), VIEWPORT)).toBe(
        resizeCursorForWorldBox(handle, worldBox(0, 0), VIEWPORT),
      );
    }
  });

  it('still turns with rotation — the frame drops shear, not rotation', () => {
    const at0 = resizeCursorForWorldBox('e', worldBox(0, 0), VIEWPORT);
    const at40 = resizeCursorForWorldBox('e', worldBox(40, 0), VIEWPORT);
    expect(at40).not.toBe(at0);
    // A quarter turn maps `e` onto what `n` draws upright.
    expect(resizeCursorForWorldBox('e', worldBox(90, 0), VIEWPORT)).toBe(
      resizeCursorForWorldBox('n', worldBox(0, 0), VIEWPORT),
    );
  });

  it('is unaffected by pan and zoom', () => {
    // The viewport is a uniform scale plus a translation, so it moves the box
    // without turning it; the cursor must not change with either.
    const base = resizeCursorForWorldBox('ne', worldBox(23, 0), VIEWPORT);
    expect(resizeCursorForWorldBox('ne', worldBox(23, 0), { x: -400, y: 900, scale: 7 })).toBe(base);
  });
});
