import { describe, it, expect, vi } from 'vitest';
import { Graphics } from 'pixi.js';
import { drawDashedRect } from '../../src/shapes/helpers';

describe('drawDashedRect', () => {
  it('strokes the perimeter with the supplied color and thickness', () => {
    const g = new Graphics();
    const strokeSpy = vi.spyOn(g, 'stroke');
    drawDashedRect(g, 0, 0, 100, 50, {
      dash: 4, gap: 4, color: 0xff7262, thickness: 1,
    });
    expect(strokeSpy).toHaveBeenCalled();
    const lastCall = strokeSpy.mock.calls[strokeSpy.mock.calls.length - 1]?.[0];
    expect(lastCall).toMatchObject({ color: 0xff7262, width: 1 });
  });

  it('handles zero-size rects without throwing', () => {
    const g = new Graphics();
    expect(() => {
      drawDashedRect(g, 0, 0, 0, 0, { dash: 4, gap: 4, color: 0xff7262, thickness: 1 });
    }).not.toThrow();
  });
});
