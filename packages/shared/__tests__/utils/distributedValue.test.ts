import { describe, expect, it } from 'vitest';
import {
  perCornerValue,
  perSideValue,
  uniformValue,
  type CornerValues,
  type PerCornerValue,
  type PerSideValue,
  type UniformValue,
} from '../../src';

describe('distributed values', () => {
  it('constructs a generic uniform value', () => {
    const value: UniformValue<string> = uniformValue('shared');

    expect(value).toEqual({ kind: 'uniform', value: 'shared' });
  });

  it('constructs a generic per-side value', () => {
    const sides = { top: 1, right: 2, bottom: 3, left: 4 };
    const value: PerSideValue<number> = perSideValue(sides);

    expect(value).toEqual({ kind: 'per-side', values: sides });
  });

  it('copies per-side aggregates defensively', () => {
    const sides = { top: 1, right: 2, bottom: 3, left: 4 };

    expect(perSideValue(sides).values).not.toBe(sides);
  });

  it('constructs a generic per-corner value in top-left clockwise order', () => {
    const corners: CornerValues<string> = {
      bottomLeft: 'bl',
      bottomRight: 'br',
      topRight: 'tr',
      topLeft: 'tl',
    };
    const value: PerCornerValue<string> = perCornerValue(corners);

    expect(value).toEqual({ kind: 'per-corner', values: corners });
    expect(Object.keys(value.values)).toEqual([
      'topLeft',
      'topRight',
      'bottomRight',
      'bottomLeft',
    ]);
  });

  it('copies per-corner aggregates defensively', () => {
    const corners = { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 };

    expect(perCornerValue(corners).values).not.toBe(corners);
  });
});
