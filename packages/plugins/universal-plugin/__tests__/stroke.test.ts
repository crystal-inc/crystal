import { describe, it, expect } from 'vitest';
import { stroke, type Stroke, type StrokeSideWidths } from '../src/stroke';
import { InvalidPaintError } from '../src/paint';

describe('stroke() factory — per-side width validation', () => {
  it('accepts a valid per-side width (rect-only override alongside the uniform scalar)', () => {
    const perSideWidth: StrokeSideWidths = {
      top: 1,
      right: 2,
      bottom: 3,
      left: 4,
    };
    const s = stroke({ color: '#000000', width: 4, perSideWidth });
    expect(s.perSideWidth).toEqual(perSideWidth);
    // `width` stays the uniform/effective scalar; `perSideWidth` is the override.
    expect(s.width).toBe(4);
  });

  it('accepts a zero side (a border with one edge unpainted)', () => {
    expect(() =>
      stroke({
        color: '#000000',
        width: 2,
        perSideWidth: { top: 0, right: 2, bottom: 0, left: 2 },
      }),
    ).not.toThrow();
  });

  it('a uniform stroke carries no perSideWidth', () => {
    const s: Stroke = stroke({ color: '#000000', width: 2 });
    expect(s.perSideWidth).toBeUndefined();
  });

  it.each(['top', 'right', 'bottom', 'left'] as const)(
    'rejects a negative %s side',
    (side) => {
      const perSideWidth = { top: 1, right: 1, bottom: 1, left: 1, [side]: -1 };
      expect(() =>
        stroke({ color: '#000000', width: 1, perSideWidth }),
      ).toThrow(InvalidPaintError);
    },
  );

  it.each(['top', 'right', 'bottom', 'left'] as const)(
    'rejects a NaN %s side',
    (side) => {
      const perSideWidth = {
        top: 1,
        right: 1,
        bottom: 1,
        left: 1,
        [side]: Number.NaN,
      };
      expect(() =>
        stroke({ color: '#000000', width: 1, perSideWidth }),
      ).toThrow(InvalidPaintError);
    },
  );

  it('rejects a non-finite (Infinity) side', () => {
    expect(() =>
      stroke({
        color: '#000000',
        width: 1,
        perSideWidth: {
          top: 1,
          right: Number.POSITIVE_INFINITY,
          bottom: 1,
          left: 1,
        },
      }),
    ).toThrow(InvalidPaintError);
  });
});
