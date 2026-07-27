import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CORNER_KEYS,
  cloneCornerValue,
  cornerValueAt,
  cornerValueEqual,
  cornerValuesEqual,
  cornersFromTuple,
  cornersToTuple,
  expandCornerValue,
  isPerCornerValue,
  mapCornerValue,
  mapCorners,
  perCornerValue,
  uniformCorners,
  uniformValue,
  withCornerValue,
  type CornerTuple,
  type CornerValue,
  type CornerValues,
} from '../../src';

const arbitraryCorners = fc.record({
  topLeft: fc.integer(),
  topRight: fc.integer(),
  bottomRight: fc.integer(),
  bottomLeft: fc.integer(),
});

describe('corner values', () => {
  it('uses clockwise order from top-left and copies constructor input', () => {
    const input = { bottomLeft: 4, bottomRight: 3, topRight: 2, topLeft: 1 };
    const value = perCornerValue(input);

    expect(CORNER_KEYS).toEqual([
      'topLeft',
      'topRight',
      'bottomRight',
      'bottomLeft',
    ]);
    expect(Object.keys(value.values)).toEqual(CORNER_KEYS);
    expect(value.values).toEqual(input);
    expect(value.values).not.toBe(input);
  });

  it('reads and expands both uniform and per-corner values', () => {
    expect(cornerValueAt(uniformValue(5), 'bottomLeft')).toBe(5);
    expect(expandCornerValue(uniformValue(5))).toEqual(uniformCorners(5));

    const perCorner = perCornerValue({
      topLeft: 1,
      topRight: 2,
      bottomRight: 3,
      bottomLeft: 4,
    });
    expect(cornerValueAt(perCorner, 'topRight')).toBe(2);
    expect(expandCornerValue(perCorner)).toEqual(perCorner.values);
    expect(expandCornerValue(perCorner)).not.toBe(perCorner.values);
  });

  it('updates one corner immutably and preserves explicit per-corner mode', () => {
    expect(withCornerValue(uniformValue(5), 'topRight', 9)).toEqual(
      perCornerValue({
        topLeft: 5,
        topRight: 9,
        bottomRight: 5,
        bottomLeft: 5,
      }),
    );

    const perCorner = perCornerValue({
      topLeft: 5,
      topRight: 5,
      bottomRight: 5,
      bottomLeft: 5,
    });
    expect(withCornerValue(perCorner, 'topLeft', 5).kind).toBe('per-corner');
    expect(withCornerValue(perCorner, 'topLeft', 5)).not.toBe(perCorner);
  });

  it('maps, clones, narrows and compares without losing distribution identity', () => {
    const perCorner: CornerValue<number> = perCornerValue({
      topLeft: 1,
      topRight: 2,
      bottomRight: 3,
      bottomLeft: 4,
    });
    const mapped = mapCornerValue(perCorner, (value) => value * 2);
    const clone = cloneCornerValue(perCorner);

    expect(mapped).toEqual(
      perCornerValue({
        topLeft: 2,
        topRight: 4,
        bottomRight: 6,
        bottomLeft: 8,
      }),
    );
    expect(mapCornerValue(uniformValue(3), (value) => value + 1)).toEqual(
      uniformValue(4),
    );
    expect(isPerCornerValue(perCorner)).toBe(true);
    expect(cornerValueEqual(perCorner, clone)).toBe(true);
    expect((clone as typeof perCorner).values).not.toBe(perCorner.values);
    expect(
      cornerValueEqual(
        uniformValue(2),
        perCornerValue({
          topLeft: 2,
          topRight: 2,
          bottomRight: 2,
          bottomLeft: 2,
        }),
      ),
    ).toBe(false);
  });

  it('maps and compares raw corner records', () => {
    const corners = uniformCorners(3);

    expect(mapCorners(corners, (value) => String(value))).toEqual({
      topLeft: '3',
      topRight: '3',
      bottomRight: '3',
      bottomLeft: '3',
    });
    expect(cornerValuesEqual(corners, { ...corners })).toBe(true);
    expect(cornerValuesEqual(corners, { ...corners, bottomLeft: 4 })).toBe(
      false,
    );
  });

  it('property: corner tuple conversion roundtrips in canonical order', () => {
    fc.assert(
      fc.property(
        fc.tuple(fc.integer(), fc.integer(), fc.integer(), fc.integer()),
        (tuple) => {
          const input = tuple as CornerTuple<number>;
          expect(cornersToTuple(cornersFromTuple(input))).toEqual(input);
        },
      ),
    );
  });

  it('property: mapping identity preserves every corner value and its mode', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer().map((value): CornerValue<number> => uniformValue(value)),
          arbitraryCorners.map(
            (values): CornerValue<number> => perCornerValue(values),
          ),
        ),
        (value) => {
          expect(
            cornerValueEqual(
              mapCornerValue(value, (part) => part),
              value,
            ),
          ).toBe(true);
        },
      ),
    );
  });

  it('property: expand exposes the same value at every named corner', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer().map((value): CornerValue<number> => uniformValue(value)),
          arbitraryCorners.map(
            (values): CornerValue<number> => perCornerValue(values),
          ),
        ),
        (value) => {
          const expanded: CornerValues<number> = expandCornerValue(value);
          for (const corner of CORNER_KEYS) {
            expect(expanded[corner]).toBe(cornerValueAt(value, corner));
          }
        },
      ),
    );
  });
});
