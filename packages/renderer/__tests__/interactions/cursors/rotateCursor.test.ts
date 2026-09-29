import { describe, expect, it } from 'vitest';
import {
  rotateCursorAngleRad,
  rotateCursorValue,
} from '../../../src/interactions/cursors/rotateCursor';
import { rotatedScreenCorners } from '../../../src/rendering/helpers/selectionGeometry';

function cornersOf(rotation: number) {
  return rotatedScreenCorners({ x: 0, y: 0, w: 100, h: 80, rotation, skew: 0 });
}

function degrees(radians: number): number {
  return ((((radians * 180) / Math.PI) % 360) + 360) % 360;
}

describe('rotate cursor orientation', () => {
  it('points outward from each corner and follows the box rotation', () => {
    for (const rotation of [0, 40, 90, -25, 180]) {
      const corners = cornersOf(rotation);
      for (const [position, offset] of [
        ['nw', -45],
        ['ne', 45],
        ['se', 135],
        ['sw', -135],
      ] as const) {
        const expected = (((rotation + offset) % 360) + 360) % 360;
        expect(degrees(rotateCursorAngleRad(position, corners))).toBeCloseTo(
          expected,
          6,
        );
      }
    }
  });

  it('keeps opposite directions distinct and wraps a complete turn', () => {
    expect(rotateCursorValue(0)).not.toBe(rotateCursorValue(Math.PI));
    expect(rotateCursorValue(0)).toBe(rotateCursorValue(2 * Math.PI));
  });

  it('rotates the SVG inside a square viewport so no corner clips the artwork', () => {
    const cursor = rotateCursorValue(Math.PI / 2);
    const encoded = /^image-set\(url\("data:image\/svg\+xml,([^"]+)"\) 2x\) 14 14, alias$/.exec(
      cursor,
    )?.[1];
    expect(encoded).toBeDefined();
    const svg = decodeURIComponent(encoded!);
    expect(svg).toContain('width="56" height="56"');
    expect(svg).toContain('rotate(90 276.5 80.5)');
  });
});
