import { describe, expect, it } from 'vitest';
import {
  cloneCornerRadius,
  cornerRadiusEqual,
  cornerRadiusFromTuple,
  cornerRadiusToTuple,
  mapCornerRadius,
  perCornerRadius,
  readCornerRadius,
  uniformCornerRadius,
  uniformCornerRadiusValue,
  withCornerRadius,
} from '../../../src/nodes/components/CornerRadius';

describe('CornerRadius domain', () => {
  it('constructs tagged uniform and per-corner values', () => {
    expect(uniformCornerRadius(8)).toEqual({ kind: 'uniform', value: 8 });
    expect(perCornerRadius({ topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 })).toEqual({
      kind: 'per-corner',
      values: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 },
    });
  });

  it('defensively copies per-corner input and clones nested values', () => {
    const values = { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 };
    const radius = perCornerRadius(values);
    expect(radius.values).not.toBe(values);
    expect(cloneCornerRadius(radius)).toEqual(radius);
    expect((cloneCornerRadius(radius) as typeof radius).values).not.toBe(radius.values);
  });

  it('converts tuples in top-left, top-right, bottom-right, bottom-left order', () => {
    const radius = cornerRadiusFromTuple([1, 2, 3, 4]);
    expect(radius).toEqual(perCornerRadius({ topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 }));
    expect(cornerRadiusToTuple(radius)).toEqual([1, 2, 3, 4]);
    expect(cornerRadiusToTuple(uniformCornerRadius(5))).toEqual([5, 5, 5, 5]);
  });

  it('reads and writes a named corner without collapsing mode identity', () => {
    const uniform = uniformCornerRadius(5);
    expect(readCornerRadius(uniform, 'bottomLeft')).toBe(5);
    expect(withCornerRadius(uniform, 'topRight', 9)).toEqual(
      perCornerRadius({ topLeft: 5, topRight: 9, bottomRight: 5, bottomLeft: 5 }),
    );

    const equalCorners = perCornerRadius({ topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 });
    expect(withCornerRadius(equalCorners, 'topLeft', 5).kind).toBe('per-corner');
  });

  it('maps and compares values while preserving the tag', () => {
    const perCorner = perCornerRadius({ topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 });
    expect(mapCornerRadius(perCorner, (value) => value * 2)).toEqual(
      perCornerRadius({ topLeft: 2, topRight: 4, bottomRight: 6, bottomLeft: 8 }),
    );
    expect(mapCornerRadius(uniformCornerRadius(3), (value) => value + 1)).toEqual(uniformCornerRadius(4));
    expect(cornerRadiusEqual(perCorner, cloneCornerRadius(perCorner))).toBe(true);
    expect(cornerRadiusEqual(perCorner, uniformCornerRadius(1))).toBe(false);
    expect(uniformCornerRadiusValue(perCorner)).toBeNull();
    expect(uniformCornerRadiusValue(uniformCornerRadius(3))).toBe(3);
  });
});
