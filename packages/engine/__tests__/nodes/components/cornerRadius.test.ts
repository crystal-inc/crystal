import { describe, expect, it } from 'vitest';
import { perCornerValue, uniformValue } from '@repo/shared';
import {
  cloneCornerRadius,
  cornerRadiusEqual,
  cornerRadiusFromTuple,
  cornerRadiusToTuple,
  mapCornerRadius,
  readCornerRadius,
  uniformCornerRadiusValue,
  withCornerRadius,
} from '../../../src/nodes/components/CornerRadius';

describe('CornerRadius domain', () => {
  it('constructs tagged uniform and per-corner values', () => {
    expect(uniformValue(8)).toEqual({ kind: 'uniform', value: 8 });
    expect(perCornerValue({ topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 })).toEqual({
      kind: 'per-corner',
      values: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 },
    });
  });

  it('defensively copies per-corner input and clones nested values', () => {
    const values = { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 };
    const radius = perCornerValue(values);
    expect(radius.values).not.toBe(values);
    expect(cloneCornerRadius(radius)).toEqual(radius);
    expect((cloneCornerRadius(radius) as typeof radius).values).not.toBe(radius.values);
  });

  it('converts tuples in top-left, top-right, bottom-right, bottom-left order', () => {
    const radius = cornerRadiusFromTuple([1, 2, 3, 4]);
    expect(radius).toEqual(perCornerValue({ topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 }));
    expect(cornerRadiusToTuple(radius)).toEqual([1, 2, 3, 4]);
    expect(cornerRadiusToTuple(uniformValue(5))).toEqual([5, 5, 5, 5]);
  });

  it('reads and writes a named corner without collapsing mode identity', () => {
    const uniform = uniformValue(5);
    expect(readCornerRadius(uniform, 'bottomLeft')).toBe(5);
    expect(withCornerRadius(uniform, 'topRight', 9)).toEqual(
      perCornerValue({ topLeft: 5, topRight: 9, bottomRight: 5, bottomLeft: 5 }),
    );

    const equalCorners = perCornerValue({ topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 });
    expect(withCornerRadius(equalCorners, 'topLeft', 5).kind).toBe('per-corner');
  });

  it('maps and compares values while preserving the tag', () => {
    const perCorner = perCornerValue({ topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 });
    expect(mapCornerRadius(perCorner, (value) => value * 2)).toEqual(
      perCornerValue({ topLeft: 2, topRight: 4, bottomRight: 6, bottomLeft: 8 }),
    );
    expect(mapCornerRadius(uniformValue(3), (value) => value + 1)).toEqual(uniformValue(4));
    expect(cornerRadiusEqual(perCorner, cloneCornerRadius(perCorner))).toBe(true);
    expect(cornerRadiusEqual(perCorner, uniformValue(1))).toBe(false);
    expect(uniformCornerRadiusValue(perCorner)).toBeNull();
    expect(uniformCornerRadiusValue(uniformValue(3))).toBe(3);
  });
});
