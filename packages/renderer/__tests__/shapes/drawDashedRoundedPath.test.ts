import { describe, it, expect, vi } from 'vitest';
import { Graphics } from 'pixi.js';
import { drawDashedRoundedPath } from '../../src/shapes/helpers';

const RECT_CORNERS = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
];

describe('drawDashedRoundedPath', () => {
  it('strokes once with default butt caps; tangent tails handle the seams', () => {
    const g = new Graphics();
    const strokeSpy = vi.spyOn(g, 'stroke');
    drawDashedRoundedPath(g, RECT_CORNERS, {
      dash: 4, gap: 4, cornerRadius: 4, color: 0xff7262, thickness: 1,
    });
    expect(strokeSpy).toHaveBeenCalledTimes(1);
    expect(strokeSpy.mock.calls[0]?.[0]).toMatchObject({ color: 0xff7262, width: 1 });
    expect(strokeSpy.mock.calls[0]?.[0]).not.toHaveProperty('cap');
  });

  it('emits one bezierCurveTo per corner', () => {
    const g = new Graphics();
    const bezierSpy = vi.spyOn(g, 'bezierCurveTo');
    drawDashedRoundedPath(g, RECT_CORNERS, {
      dash: 4, gap: 4, cornerRadius: 4, color: 0xff7262, thickness: 1,
    });
    expect(bezierSpy).toHaveBeenCalledTimes(RECT_CORNERS.length);
  });

  it('returns early without stroking when fewer than 3 points', () => {
    const g = new Graphics();
    const strokeSpy = vi.spyOn(g, 'stroke');
    drawDashedRoundedPath(g, [{ x: 0, y: 0 }, { x: 10, y: 0 }], {
      dash: 4, gap: 4, cornerRadius: 4, color: 0xff7262, thickness: 1,
    });
    expect(strokeSpy).not.toHaveBeenCalled();
  });


  it('does not throw on cornerRadius = 0 (sharp corners)', () => {
    const g = new Graphics();
    expect(() => {
      drawDashedRoundedPath(g, RECT_CORNERS, {
        dash: 4, gap: 4, cornerRadius: 0, color: 0xff7262, thickness: 1,
      });
    }).not.toThrow();
  });
});
