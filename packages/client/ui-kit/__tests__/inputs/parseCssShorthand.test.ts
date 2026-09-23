import { describe, it, expect } from 'vitest';
import {
  parseCssShorthand,
  expandShorthandToSides,
  expandShorthandToCorners,
} from '../../src/inputs/parseCssShorthand';

describe('parseCssShorthand', () => {
  it('1 value: "16" → [16]', () => {
    expect(parseCssShorthand('16')).toEqual({ values: [16] });
  });

  it('2 values: "16 23" → [16, 23]', () => {
    expect(parseCssShorthand('16 23')).toEqual({ values: [16, 23] });
  });

  it('3 values: "1 2 3" → [1, 2, 3]', () => {
    expect(parseCssShorthand('1 2 3')).toEqual({ values: [1, 2, 3] });
  });

  it('4 values: "1 2 3 4" → [1, 2, 3, 4]', () => {
    expect(parseCssShorthand('1 2 3 4')).toEqual({ values: [1, 2, 3, 4] });
  });

  it('multiple spaces: "16  23" → [16, 23]', () => {
    expect(parseCssShorthand('16  23')).toEqual({ values: [16, 23] });
  });

  it('leading/trailing whitespace tolerated', () => {
    expect(parseCssShorthand('  16 23  ')).toEqual({ values: [16, 23] });
  });

  it('decimals: "8.5 4.25" → [8.5, 4.25]', () => {
    expect(parseCssShorthand('8.5 4.25')).toEqual({ values: [8.5, 4.25] });
  });

  it('zero: "0" → [0] (a valid, non-negative length)', () => {
    expect(parseCssShorthand('0')).toEqual({ values: [0] });
    expect(parseCssShorthand('0px')).toEqual({ values: [0] });
    expect(parseCssShorthand('0 0 0 0')).toEqual({ values: [0, 0, 0, 0] });
  });

  it('leading-dot decimal: ".5" → [0.5]', () => {
    expect(parseCssShorthand('.5')).toEqual({ values: [0.5] });
    expect(parseCssShorthand('.25rem')).toEqual({ values: [4] }); // .25 * 16
  });

  it('rejects scientific notation ("1e3" is not a valid length)', () => {
    expect(parseCssShorthand('1e3')).toEqual({ error: expect.any(String) });
  });

  it('px suffix: "16px 23px" → [16, 23]', () => {
    expect(parseCssShorthand('16px 23px')).toEqual({ values: [16, 23] });
  });

  it('rem suffix multiplies by default baseFontSize=16', () => {
    expect(parseCssShorthand('1rem 0.5rem')).toEqual({ values: [16, 8] });
  });

  it('rem suffix uses provided baseFontSize', () => {
    expect(parseCssShorthand('1rem 0.5rem', { baseFontSize: 20 })).toEqual({
      values: [20, 10],
    });
  });

  it('mixed px + rem in one shorthand', () => {
    expect(parseCssShorthand('16px 1rem')).toEqual({ values: [16, 16] });
  });

  it('5 values → error mentioning "1 to 4"', () => {
    const result = parseCssShorthand('1 2 3 4 5');
    expect(result).toEqual({ error: expect.stringContaining('1 to 4') });
  });

  it('non-numeric → error', () => {
    expect(parseCssShorthand('abc')).toEqual({ error: expect.any(String) });
  });

  it('empty → error', () => {
    expect(parseCssShorthand('')).toEqual({ error: expect.any(String) });
  });

  it('whitespace-only → error', () => {
    expect(parseCssShorthand('   ')).toEqual({ error: expect.any(String) });
  });

  it('negative → error mentioning "non-negative"', () => {
    expect(parseCssShorthand('-5')).toEqual({
      error: expect.stringContaining('non-negative'),
    });
  });

  it('allows signed values only when a field opts into its own policy', () => {
    expect(parseCssShorthand('-5 -.25rem', { allowNegative: true })).toEqual({
      values: [-5, -4],
    });
  });

  it('mixed valid + invalid → error', () => {
    expect(parseCssShorthand('16 abc')).toEqual({ error: expect.any(String) });
  });
});

describe('expandShorthandToSides', () => {
  it('1 value → all 4 sides equal', () => {
    expect(expandShorthandToSides([8])).toEqual({
      top: 8,
      right: 8,
      bottom: 8,
      left: 8,
    });
  });

  it('2 values → vertical / horizontal', () => {
    expect(expandShorthandToSides([16, 23])).toEqual({
      top: 16,
      right: 23,
      bottom: 16,
      left: 23,
    });
  });

  it('3 values → top / horizontal / bottom', () => {
    expect(expandShorthandToSides([1, 2, 3])).toEqual({
      top: 1,
      right: 2,
      bottom: 3,
      left: 2,
    });
  });

  it('4 values → top / right / bottom / left', () => {
    expect(expandShorthandToSides([1, 2, 3, 4])).toEqual({
      top: 1,
      right: 2,
      bottom: 3,
      left: 4,
    });
  });

  it('throws on unexpected length', () => {
    expect(() => expandShorthandToSides([])).toThrow();
    expect(() => expandShorthandToSides([1, 2, 3, 4, 5])).toThrow();
  });
});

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
