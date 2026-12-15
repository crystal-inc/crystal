import { describe, expect, it } from 'vitest';
import { paintToCss } from '../../src/color/paintToCss';

const STOPS = [
  { id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
];

describe('paintToCss', () => {
  it.each([
    [90, 180], // top to bottom
    [0, 90], // left to right
  ])('previews a linear gradient at model %d as CSS %ddeg', (angle, css) => {
    expect(
      paintToCss({ type: 'linear-gradient', stops: STOPS, angle }),
    ).toMatch(new RegExp(`^linear-gradient\\(${css}deg, `));
  });
});
