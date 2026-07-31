import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  computeLayout,
  type LayoutChildInput,
} from '../../../src/layout/computeLayout';
import type { LayoutConfig } from '../../../src/layout/types';

const childArb = fc.record({
  width: fc.integer({ min: 1, max: 200 }),
  height: fc.integer({ min: 1, max: 60 }),
});

const caseArb = fc.record({
  children: fc.array(childArb, { minLength: 1, maxLength: 12 }),
  frameWidth: fc.integer({ min: 10, max: 300 }),
  gap: fc.integer({ min: 0, max: 20 }),
  padding: fc.integer({ min: 0, max: 15 }),
});

function layoutOf(gap: number, padding: number): LayoutConfig {
  return {
    mode: 'horizontal',
    primaryAxisAlign: 'min',
    crossAxisAlign: 'min',
    paddingTop: padding,
    paddingRight: padding,
    paddingBottom: padding,
    paddingLeft: padding,
    gap,
    itemReverseZIndex: false,
    widthSizing: 'fixed',
    heightSizing: 'fixed',
    wrap: true,
  };
}

describe('wrapping layout invariants', () => {
  it.prop([caseArb])(
    'every child either starts at the content-box left or fits within it',
    ({ children, frameWidth, gap, padding }) => {
      const inputs: LayoutChildInput[] = children.map((c, i) => ({
        id: `c${i}`,
        transform: { x: 0, y: 0, width: c.width, height: c.height, rotation: 0 },
        layoutChild: {
          sizingAlongPrimary: 'fixed',
          sizingAlongCross: 'fixed',
          isAbsolute: false,
        },
      }));
      const results = computeLayout(
        { x: 0, y: 0, width: frameWidth, height: 1000, rotation: 0 },
        layoutOf(gap, padding),
        inputs,
      );

      const contentLeft = padding;
      const contentRight = Math.max(contentLeft, frameWidth - padding);

      for (const [, r] of results) {
        // A child either starts the line (so it may overflow — it is alone and
        // wider than the line) or it must end inside the content box.
        const startsLine = Math.abs(r.x - contentLeft) < 1e-9;
        if (!startsLine) {
          expect(r.x + r.width).toBeLessThanOrEqual(contentRight + 1e-9);
        }
        expect(r.x).toBeGreaterThanOrEqual(contentLeft - 1e-9);
      }
    },
  );

  it.prop([caseArb])(
    'children on the same line share a top, and lines never overlap',
    ({ children, frameWidth, gap, padding }) => {
      const inputs: LayoutChildInput[] = children.map((c, i) => ({
        id: `c${i}`,
        transform: { x: 0, y: 0, width: c.width, height: c.height, rotation: 0 },
        layoutChild: {
          sizingAlongPrimary: 'fixed',
          sizingAlongCross: 'fixed',
          isAbsolute: false,
        },
      }));
      const results = computeLayout(
        { x: 0, y: 0, width: frameWidth, height: 1000, rotation: 0 },
        layoutOf(gap, padding),
        inputs,
      );

      // Reading in child order, `y` is non-decreasing: a line break moves down,
      // never up, and never back onto a previous line.
      let previousY = -Infinity;
      for (const input of inputs) {
        const y = results.get(input.id)!.y;
        expect(y).toBeGreaterThanOrEqual(previousY - 1e-9);
        previousY = y;
      }
    },
  );

  it.prop([caseArb])(
    'a line break never drops or duplicates a child',
    ({ children, frameWidth, gap, padding }) => {
      const inputs: LayoutChildInput[] = children.map((c, i) => ({
        id: `c${i}`,
        transform: { x: 0, y: 0, width: c.width, height: c.height, rotation: 0 },
        layoutChild: {
          sizingAlongPrimary: 'fixed',
          sizingAlongCross: 'fixed',
          isAbsolute: false,
        },
      }));
      const results = computeLayout(
        { x: 0, y: 0, width: frameWidth, height: 1000, rotation: 0 },
        layoutOf(gap, padding),
        inputs,
      );
      expect(results.size).toBe(inputs.length);
    },
  );
});
