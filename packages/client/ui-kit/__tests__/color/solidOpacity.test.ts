import { describe, expect, it } from 'vitest';
import {
  effectiveSolidOpacity,
  normalizeSolidOpacity,
} from '../../src/color/solidOpacity';

describe('effectiveSolidOpacity', () => {
  it('multiplies color alpha by paint opacity', () => {
    expect(effectiveSolidOpacity({ r: 1, g: 0, b: 0, a: 0.5 }, 0.8)).toBe(0.4);
  });

  it('clamps a combined opacity above one', () => {
    expect(effectiveSolidOpacity({ r: 1, g: 0, b: 0, a: 2 }, 0.8)).toBe(1);
  });
});

describe('normalizeSolidOpacity', () => {
  it('moves alpha ownership to paint opacity', () => {
    const color = { r: 0.2, g: 0.3, b: 0.4, a: 0.4 };

    expect(normalizeSolidOpacity(color, 0.65)).toEqual({
      color: { ...color, a: 1 },
      opacity: 0.65,
    });
  });

  it('clamps the resulting paint opacity', () => {
    expect(
      normalizeSolidOpacity({ r: 0.2, g: 0.3, b: 0.4, a: 0.4 }, -0.1),
    ).toEqual({
      color: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
      opacity: 0,
    });
  });
});
