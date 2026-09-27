import { describe, expect, it } from 'vitest';
import * as snapping from '../../src/snapping';

describe('object snap reach', () => {
  it.each([
    [0.25, 20],
    [1, 5],
    [2, 3],
    [4, 2],
  ])('rounds the canvas reach up at scale %s', (scale, want) => {
    expect(snapping.getObjectSnapThreshold({ x: 0, y: 0, scale })).toBe(want);
  });
});
