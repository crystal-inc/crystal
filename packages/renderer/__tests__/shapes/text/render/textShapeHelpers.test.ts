import { describe, it, expect } from 'vitest';
import { parseColorToTint } from '../../../../src/shapes/text/render/textShapeHelpers';

describe('parseColorToTint', () => {
  it('splits a hex color into 24-bit tint + opaque alpha', () => {
    expect(parseColorToTint('#FF0000')).toEqual({ tint: 0xff0000, alpha: 1 });
    expect(parseColorToTint('#00FF00')).toEqual({ tint: 0x00ff00, alpha: 1 });
    expect(parseColorToTint('#0000FF')).toEqual({ tint: 0x0000ff, alpha: 1 });
  });

  it('rides translucency on the alpha channel, not the tint', () => {
    const { tint, alpha } = parseColorToTint('rgba(0, 0, 0, 0.5)');
    expect(tint).toBe(0x000000);
    expect(alpha).toBeCloseTo(0.5, 5);
  });

  // Regression: the decoration overlay routes its color through this helper so
  // an unresolved `'currentColor'` (or any unparseable value) can NEVER reach
  // PIXI `.stroke({ color })` as a raw string — which would throw and abort the
  // whole text node's repaint for that frame.
  it('falls back to opaque black for unparseable inputs (currentColor, garbage)', () => {
    expect(parseColorToTint('currentColor')).toEqual({ tint: 0x000000, alpha: 1 });
    expect(parseColorToTint('not-a-real-color')).toEqual({ tint: 0x000000, alpha: 1 });
    expect(parseColorToTint('')).toEqual({ tint: 0x000000, alpha: 1 });
  });
});
