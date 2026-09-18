import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { resolveCurrentLayoutBox } from '../../../src/layout';
import { createTestNode } from '../../../src/testing';

function layoutFrame() {
  return createTestNode('frame', {
    children: {
      clipContent: false,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 10, right: 20, bottom: 30, left: 40 },
        strokesIncludedInLayout: true,
      },
    },
  });
}

describe('current layout box invariants', () => {
  it.prop([fc.integer({ min: 1, max: 8 })])(
    '[AL-PROPERTY-022] equivalent stroke paint cardinality cannot multiply physical layout insets',
    (paintCount) => {
      const frame = layoutFrame();
      const stroke = {
        ...createDefaultStroke(),
        position: 'inside' as const,
        weight: uniformValue(7),
      };
      frame.components.strokes = {
        strokes: Array.from({ length: paintCount }, () => ({ ...stroke })),
      };

      expect(resolveCurrentLayoutBox(frame)?.layoutStroke).toEqual({
        top: 7,
        right: 7,
        bottom: 7,
        left: 7,
      });
    },
  );

  it.prop([
    fc.record({
      top: fc.integer({ min: -100, max: 100 }),
      right: fc.integer({ min: -100, max: 100 }),
      bottom: fc.integer({ min: -100, max: 100 }),
      left: fc.integer({ min: -100, max: 100 }),
    }),
    fc.integer({ min: 0, max: 50 }),
  ])(
    '[AL-E2E-BOX-009][AL-PROBE-077] asymmetric signed padding with an included Inside stroke always produces finite non-negative hard minima',
    (padding, strokeWeight) => {
      const frame = layoutFrame();
      frame.components.children!.flexLayout = {
        ...frame.components.children!.flexLayout!,
        padding,
      };
      frame.components.strokes = {
        strokes: [
          {
            ...createDefaultStroke(),
            position: 'inside',
            weight: uniformValue(strokeWeight),
          },
        ],
      };

      const box = resolveCurrentLayoutBox(frame)!;
      expect(box.padding).toEqual(padding);
      expect(box.layoutStroke).toEqual({
        top: strokeWeight,
        right: strokeWeight,
        bottom: strokeWeight,
        left: strokeWeight,
      });
      expect(box.hardMinimum.width).toBeGreaterThanOrEqual(0);
      expect(box.hardMinimum.height).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(box.hardMinimum.width)).toBe(true);
      expect(Number.isFinite(box.hardMinimum.height)).toBe(true);
    },
  );
});
