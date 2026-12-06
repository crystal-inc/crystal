import { describe, it, expect } from 'vitest';
import { expandShorthandToCorners } from '../../src/inputs/parseCssShorthand';

describe('expandShorthandToCorners', () => {
  it('1 value → all 4 corners equal', () => {
    expect(expandShorthandToCorners([8])).toEqual({
      topLeft: 8,
      topRight: 8,
      bottomRight: 8,
      bottomLeft: 8,
    });
  });

  it('2 values → TL=BR / TR=BL (diagonals)', () => {
    expect(expandShorthandToCorners([10, 20])).toEqual({
      topLeft: 10,
      topRight: 20,
      bottomRight: 10,
      bottomLeft: 20,
    });
  });

  it('3 values → TL / TR=BL / BR', () => {
    expect(expandShorthandToCorners([1, 2, 3])).toEqual({
      topLeft: 1,
      topRight: 2,
      bottomRight: 3,
      bottomLeft: 2,
    });
  });

  it('4 values → TL / TR / BR / BL (clockwise from top-left)', () => {
    expect(expandShorthandToCorners([1, 2, 3, 4])).toEqual({
      topLeft: 1,
      topRight: 2,
      bottomRight: 3,
      bottomLeft: 4,
    });
  });

  it('throws on unexpected length', () => {
    expect(() => expandShorthandToCorners([])).toThrow();
    expect(() => expandShorthandToCorners([1, 2, 3, 4, 5])).toThrow();
  });
});
