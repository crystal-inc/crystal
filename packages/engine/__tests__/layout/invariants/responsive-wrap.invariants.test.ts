import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
  canonicalizeFlexState,
  resolveFlexLayout,
  scaleFlexItemWrapBasis,
  type AuthoredFlexState,
} from '../../../src/layout';

it.prop([
  fc.integer({ min: 1, max: 20 }),
  fc.integer({ min: 10, max: 240 }),
  fc.integer({ min: 0, max: 30 }),
  fc.integer({ min: 40, max: 1500 }),
  fc.integer({ min: 40, max: 1500 }),
])(
  'wrapped tracks are independent of previous allocations and return to the original layout after resizing',
  (count, basis, gap, width, nextWidth) => {
    const state: AuthoredFlexState = {
      provenance: { surface: 'invariant', revision: 'responsive' },
      container: {
        ...DEFAULT_FLEX_LAYOUT,
        wrap: true,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        wrapTrackSizing: 'equal',
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        distribution: { mode: 'packed', gap },
        counterAxis: { mode: 'auto', gap },
        geometry: { x: 0, y: 0, width, height: 30 },
      },
      items: Array.from({ length: count }, (_, i) => ({
        id: `card-${i}`,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        wrapBasis: basis,
        geometry: { x: 0, y: 0, width: 1, height: 30 },
      })),
    };
    const solve = (authored: AuthoredFlexState) =>
      resolveFlexLayout(canonicalizeFlexState(authored).state);
    const baseline = solve(state);
    expect(baseline.diagnostics).toEqual([]);
    const after = (
      geometry: typeof baseline,
      width: number,
    ): AuthoredFlexState => ({
      ...state,
      container: {
        ...state.container,
        geometry: { ...geometry.container, width },
      },
      items: state.items.map((item) => ({
        ...item,
        geometry: geometry.items.get(item.id)!,
      })),
    });
    const narrowed = solve(after(baseline, nextWidth));
    const returned = solve(after(narrowed, width));
    expect(returned.items).toEqual(baseline.items);
    expect(returned.container).toEqual(baseline.container);
    const trackCount = Math.min(
      count,
      Math.max(1, Math.floor((width + gap) / (basis + gap))),
    );
    const trackWidth = (width - (trackCount - 1) * gap) / trackCount;
    for (const item of baseline.items.values()) {
      expect(item.width).toBeCloseTo(trackWidth, 8);
      expect(item.x + item.width).toBeLessThanOrEqual(width + 1e-8);
    }
  },
);

it.prop([
  fc.integer({ min: 0, max: 1_000_000 }),
  fc.integer({ min: 1, max: 1000 }),
  fc.integer({ min: 1, max: 1000 }),
])(
  'scaling a source wrap basis composes without deriving it from the last Fill width',
  (basis, first, second) => {
    const item = { ...DEFAULT_FLEX_ITEM_LAYOUT, wrapBasis: basis };
    const scaled = { ...item, wrapBasis: scaleFlexItemWrapBasis(item, first) };
    expect(scaleFlexItemWrapBasis(scaled, second)).toBe(
      scaleFlexItemWrapBasis(item, first * second),
    );
    expect(item.wrapBasis).toBe(basis);
    expect(
      scaleFlexItemWrapBasis(DEFAULT_FLEX_ITEM_LAYOUT, first),
    ).toBeUndefined();
  },
);
