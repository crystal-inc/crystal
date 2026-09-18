import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  scaleFlexItemBounds,
  scaleFlexLayoutLengths,
  type FlexItemLayout,
  type FlexLayout,
} from '../../src/layout';

const length = fc.integer({ min: -1_000_000, max: 1_000_000 });
const scaleFactor = fc.integer({ min: 1, max: 1_000 });

const layout = fc.record<FlexLayout>({
  mode: fc.constant('flex'),
  direction: fc.constantFrom('horizontal', 'vertical'),
  sizing: fc.record({
    horizontal: fc.constantFrom('fixed', 'hug'),
    vertical: fc.constantFrom('fixed', 'hug'),
  }),
  alignment: fc.record({
    horizontal: fc.constantFrom('start', 'center', 'end', 'baseline'),
    vertical: fc.constantFrom('start', 'center', 'end', 'baseline'),
  }),
  distribution: fc.record({
    mode: fc.constantFrom('packed', 'between', 'around', 'evenly'),
    gap: length,
  }),
  wrap: fc.boolean(),
  counterAxis: fc.record({
    mode: fc.constantFrom('auto', 'space-between'),
    gap: fc.oneof(fc.constant(undefined), length),
  }),
  stacking: fc.constantFrom('last-on-top', 'first-on-top'),
  padding: fc.record({
    top: length,
    right: length,
    bottom: length,
    left: length,
  }),
  strokesIncludedInLayout: fc.boolean(),
});

const item = fc.record<FlexItemLayout>({
  sizing: fc.record({
    horizontal: fc.constantFrom('fixed', 'hug', 'fill'),
    vertical: fc.constantFrom('fixed', 'hug', 'fill'),
  }),
  participation: fc.constantFrom('flow', 'absolute'),
  bounds: fc.record({
    horizontal: fc.record({
      min: fc.oneof(fc.constant(undefined), length),
      max: fc.oneof(fc.constant(undefined), length),
    }),
    vertical: fc.record({
      min: fc.oneof(fc.constant(undefined), length),
      max: fc.oneof(fc.constant(undefined), length),
    }),
  }),
});

describe('scaleFlexLayoutLengths', () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid public scale factor %s',
    (factor) => {
      const [authored] = fc.sample(layout, 1);
      expect(() => scaleFlexLayoutLengths(authored!, factor)).toThrow(
        'Flex length scale factor must be positive and finite',
      );
    },
  );

  it('preserves modes and optional linked-gap representation at identity', () => {
    const authored: FlexLayout = {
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

    expect(scaleFlexLayoutLengths(authored, 1)).toEqual(authored);
    expect(scaleFlexLayoutLengths(authored, 2).counterAxis).toEqual({
      mode: 'auto',
    });
  });

  it('composes exactly for bounded integral lengths and never mutates authored state', () => {
    fc.assert(
      fc.property(
        layout,
        scaleFactor,
        scaleFactor,
        (authored, first, second) => {
          const before = structuredClone(authored);
          const composed = scaleFlexLayoutLengths(
            scaleFlexLayoutLengths(authored, first),
            second,
          );
          const direct = scaleFlexLayoutLengths(authored, first * second);

          expect(composed).toEqual(direct);
          expect(authored).toEqual(before);
          expect(composed.mode).toBe(authored.mode);
          expect(composed.direction).toBe(authored.direction);
          expect(composed.sizing).toEqual(authored.sizing);
          expect(composed.alignment).toEqual(authored.alignment);
          expect(composed.distribution.mode).toBe(authored.distribution.mode);
          expect(composed.wrap).toBe(authored.wrap);
          expect(composed.stacking).toBe(authored.stacking);
          expect(composed.strokesIncludedInLayout).toBe(
            authored.strokesIncludedInLayout,
          );
        },
      ),
    );
  });
});

describe('scaleFlexItemBounds', () => {
  it.each([0, -1, Number.NaN, Number.NEGATIVE_INFINITY])(
    'rejects an invalid public scale factor %s',
    (factor) => {
      const [authored] = fc.sample(item, 1);
      expect(() => scaleFlexItemBounds(authored!, factor)).toThrow(
        'Flex length scale factor must be positive and finite',
      );
    },
  );

  it('preserves an entirely unbounded item', () => {
    const authored: FlexItemLayout = {
      sizing: { horizontal: 'fill', vertical: 'hug' },
      participation: 'absolute',
      bounds: { horizontal: {}, vertical: {} },
    };

    expect(scaleFlexItemBounds(authored, 3)).toEqual({
      horizontal: {},
      vertical: {},
    });
  });

  it('composes exactly for every optional-bound shape and never mutates the item', () => {
    fc.assert(
      fc.property(item, scaleFactor, scaleFactor, (authored, first, second) => {
        const before = structuredClone(authored);
        const once = scaleFlexItemBounds(authored, first);
        const intermediate = { ...authored, bounds: once };
        const composed = scaleFlexItemBounds(intermediate, second);
        const direct = scaleFlexItemBounds(authored, first * second);

        expect(composed).toEqual(direct);
        expect(authored).toEqual(before);
        expect(intermediate.sizing).toBe(authored.sizing);
        expect(intermediate.participation).toBe(authored.participation);
      }),
    );
  });
});
