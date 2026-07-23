import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SIDE_KEYS,
  cloneSideValue,
  expandSideValue,
  isPerSideValue,
  mapSideValue,
  mapSides,
  perSideValue,
  sideValueAt,
  sideValueEqual,
  sideValuesEqual,
  uniformSides,
  uniformValue,
  withSideValue,
  type SideValue,
  type SideValues,
} from '../../src';

const arbitrarySides = fc.record({
  top: fc.integer(),
  right: fc.integer(),
  bottom: fc.integer(),
  left: fc.integer(),
});

describe('side values', () => {
  it('uses the canonical top, right, bottom, left order and copies constructor input', () => {
    const input = { left: 4, bottom: 3, right: 2, top: 1 };
    const value = perSideValue(input);

    expect(SIDE_KEYS).toEqual(['top', 'right', 'bottom', 'left']);
    expect(Object.keys(value.values)).toEqual(SIDE_KEYS);
    expect(value.values).toEqual(input);
    expect(value.values).not.toBe(input);
  });

  it('reads and expands both uniform and per-side values', () => {
    expect(sideValueAt(uniformValue(5), 'left')).toBe(5);
    expect(expandSideValue(uniformValue(5))).toEqual(uniformSides(5));

    const perSide = perSideValue({ top: 1, right: 2, bottom: 3, left: 4 });
    expect(sideValueAt(perSide, 'right')).toBe(2);
    expect(expandSideValue(perSide)).toEqual(perSide.values);
    expect(expandSideValue(perSide)).not.toBe(perSide.values);
  });

  it('updates one side immutably and preserves explicit per-side mode', () => {
    expect(withSideValue(uniformValue(5), 'right', 9)).toEqual(
      perSideValue({ top: 5, right: 9, bottom: 5, left: 5 }),
    );

    const perSide = perSideValue({ top: 5, right: 5, bottom: 5, left: 5 });
    expect(withSideValue(perSide, 'top', 5).kind).toBe('per-side');
    expect(withSideValue(perSide, 'top', 5)).not.toBe(perSide);
  });

  it('maps, clones, narrows and compares without losing distribution identity', () => {
    const perSide: SideValue<number> = perSideValue({
      top: 1,
      right: 2,
      bottom: 3,
      left: 4,
    });
    const mapped = mapSideValue(perSide, (value) => value * 2);
    const clone = cloneSideValue(perSide);

    expect(mapped).toEqual(
      perSideValue({ top: 2, right: 4, bottom: 6, left: 8 }),
    );
    expect(mapSideValue(uniformValue(3), (value) => value + 1)).toEqual(
      uniformValue(4),
    );
    expect(isPerSideValue(perSide)).toBe(true);
    expect(sideValueEqual(perSide, clone)).toBe(true);
    expect((clone as typeof perSide).values).not.toBe(perSide.values);
    expect(
      sideValueEqual(
        uniformValue(2),
        perSideValue({ top: 2, right: 2, bottom: 2, left: 2 }),
      ),
    ).toBe(false);
  });

  it('maps and compares raw side records', () => {
    const sides = uniformSides(3);

    expect(mapSides(sides, (value) => String(value))).toEqual({
      top: '3',
      right: '3',
      bottom: '3',
      left: '3',
    });
    expect(sideValuesEqual(sides, { ...sides })).toBe(true);
    expect(sideValuesEqual(sides, { ...sides, left: 4 })).toBe(false);
  });

  it('property: mapping identity preserves every side value and its mode', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer().map((value): SideValue<number> => uniformValue(value)),
          arbitrarySides.map(
            (values): SideValue<number> => perSideValue(values),
          ),
        ),
        (value) => {
          expect(
            sideValueEqual(
              mapSideValue(value, (part) => part),
              value,
            ),
          ).toBe(true);
        },
      ),
    );
  });

  it('property: expand exposes the same value at every named side', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer().map((value): SideValue<number> => uniformValue(value)),
          arbitrarySides.map(
            (values): SideValue<number> => perSideValue(values),
          ),
        ),
        (value) => {
          const expanded: SideValues<number> = expandSideValue(value);
          for (const side of SIDE_KEYS) {
            expect(expanded[side]).toBe(sideValueAt(value, side));
          }
        },
      ),
    );
  });
});
