import { describe, it, expect } from 'vitest';
import { getSnapPoints } from '../../src/snapping/getSnapPoints';

describe('getSnapPoints', () => {
  it('returns 6 snap values for a bounds', () => {
    const bounds = { x: 100, y: 200, width: 50, height: 80 };
    const result = getSnapPoints(bounds);

    expect(result).toEqual({
      left: 100,
      right: 150,
      centerX: 125,
      top: 200,
      bottom: 280,
      centerY: 240,
    });
  });

  it('handles zero-size bounds', () => {
    const bounds = { x: 10, y: 20, width: 0, height: 0 };
    const result = getSnapPoints(bounds);

    expect(result).toEqual({
      left: 10,
      right: 10,
      centerX: 10,
      top: 20,
      bottom: 20,
      centerY: 20,
    });
  });
});
