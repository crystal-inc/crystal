import type { SolidPaint } from '@repo/paint';
import { describe, expect, it } from 'vitest';
import { editOfSelectionColor } from '@/features/editor/core/operations/selection-colors/editOfSelectionColor';

const solid = (a: number, r = 0): SolidPaint => ({
  type: 'solid',
  color: { r, g: 1, b: 0, a },
});

describe('editOfSelectionColor', () => {
  it("leaves a token's color whole while only the opacity moves", () => {
    const entry = { boundPath: 'brand.alpha', paint: solid(0.5) };
    // A picker says the opacity that is painted: the token's times the paint's.
    expect(editOfSelectionColor(entry, solid(1), 0.25)).toEqual({
      paint: solid(0.5),
      opacity: 0.5,
    });
  });

  it('cannot paint more of a token than the token has', () => {
    const entry = { boundPath: 'brand.alpha', paint: solid(0.5) };
    expect(editOfSelectionColor(entry, solid(1), 0.8).opacity).toBe(1);
  });

  it('takes another color, and any edit of a color no token gives, as picked', () => {
    const bound = { boundPath: 'brand.alpha', paint: solid(0.5) };
    const free = { boundPath: null, paint: solid(0.5) };
    expect(editOfSelectionColor(bound, solid(1, 1), 0.25)).toEqual({
      paint: solid(1, 1),
      opacity: 0.25,
    });
    expect(editOfSelectionColor(free, solid(1), 0.25)).toEqual({
      paint: solid(1),
      opacity: 0.25,
    });
  });
});
