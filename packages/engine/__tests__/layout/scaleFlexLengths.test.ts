import { describe, expect, it } from 'vitest';
import {
  scaleFlexItemBounds,
  scaleFlexLayoutLengths,
  type FlexItemLayout,
  type FlexLayout,
} from '../../src/layout';

const layoutFixture: FlexLayout = {
  mode: 'flex',
  direction: 'horizontal',
  sizing: { horizontal: 'hug', vertical: 'fixed' },
  alignment: { horizontal: 'center', vertical: 'baseline' },
  distribution: { mode: 'around', gap: -12 },
  wrap: true,
  counterAxis: { mode: 'auto' },
  stacking: 'first-on-top',
  padding: { top: -4, right: 6, bottom: 8, left: 10 },
  strokesIncludedInLayout: true,
};

const itemFixture: FlexItemLayout = {
  sizing: { horizontal: 'fill', vertical: 'hug' },
  participation: 'absolute',
  bounds: { horizontal: {}, vertical: {} },
};

describe('scaleFlexLayoutLengths', () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid public scale factor %s',
    (factor) => {
      expect(() => scaleFlexLayoutLengths(layoutFixture, factor)).toThrow(
        'Flex length scale factor must be positive and finite',
      );
    },
  );

  it('preserves modes and optional linked-gap representation at identity', () => {
    expect(scaleFlexLayoutLengths(layoutFixture, 1)).toEqual(layoutFixture);
    expect(scaleFlexLayoutLengths(layoutFixture, 2).counterAxis).toEqual({
      mode: 'auto',
    });
  });
});

describe('scaleFlexItemBounds', () => {
  it.each([0, -1, Number.NaN, Number.NEGATIVE_INFINITY])(
    'rejects an invalid public scale factor %s',
    (factor) => {
      expect(() => scaleFlexItemBounds(itemFixture, factor)).toThrow(
        'Flex length scale factor must be positive and finite',
      );
    },
  );

  it('preserves an entirely unbounded item', () => {
    expect(scaleFlexItemBounds(itemFixture, 3)).toEqual({
      horizontal: {},
      vertical: {},
    });
  });
});
