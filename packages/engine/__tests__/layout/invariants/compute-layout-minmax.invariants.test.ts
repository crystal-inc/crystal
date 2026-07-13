import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import { computeLayout, type LayoutChildInput } from '../../../src/layout/computeLayout';
import type { LayoutConfig, LayoutChildConfig } from '../../../src/layout/types';
import type { TransformComponent } from '../../../src/nodes/types';

const transform = (width: number, height: number): TransformComponent => ({
  x: 0,
  y: 0,
  width,
  height,
  rotation: 0,
});

const layout = (mode: 'horizontal' | 'vertical'): LayoutConfig => ({
  mode,
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  gap: 0,
  itemReverseZIndex: false,
  widthSizing: 'fixed',
  heightSizing: 'fixed',
});

/** A plain, shrinkable spec for a fill child's weight + optional clamp. */
interface ChildSpec {
  weight: number;
  lo: number | undefined;
  span: number | undefined; // max = lo + span, keeping max >= min
}

const childSpecArb = (): fc.Arbitrary<ChildSpec> =>
  fc.record({
    weight: fc.integer({ min: 0, max: 5 }),
    lo: fc.option(fc.integer({ min: 0, max: 400 }), { nil: undefined }),
    span: fc.option(fc.integer({ min: 0, max: 400 }), { nil: undefined }),
  });

function buildChild(spec: ChildSpec, index: number, mode: 'horizontal' | 'vertical'): LayoutChildInput {
  const min = spec.lo;
  const max = spec.span === undefined ? undefined : (spec.lo ?? 0) + spec.span;
  const config: LayoutChildConfig = {
    sizingAlongPrimary: 'fill',
    sizingAlongCross: 'fixed',
    isAbsolute: false,
    primaryGrow: spec.weight,
  };
  if (mode === 'horizontal') {
    if (min !== undefined) config.minWidth = min;
    if (max !== undefined) config.maxWidth = max;
  } else {
    if (min !== undefined) config.minHeight = min;
    if (max !== undefined) config.maxHeight = max;
  }
  return { id: `c${index}`, transform: transform(10, 10), layoutChild: config };
}

it.prop([
  fc.constantFrom<'horizontal' | 'vertical'>('horizontal', 'vertical'),
  fc.integer({ min: 0, max: 3000 }),
  fc.array(childSpecArb(), { minLength: 1, maxLength: 6 }),
])('freeze-redistribute terminates and every fill child lands within [min, max]', (mode, frameSpan, specs) => {
  const isHorizontal = mode === 'horizontal';
  const children = specs.map((spec, i) => buildChild(spec, i, mode));
  const frame = transform(isHorizontal ? frameSpan : 100, isHorizontal ? 100 : frameSpan);

  // The bounded solver must return (no hang) — reaching this line proves it.
  const result = computeLayout(frame, layout(mode), children);

  for (const child of children) {
    const cfg = child.layoutChild!;
    const size = isHorizontal ? result.get(child.id)!.width : result.get(child.id)!.height;
    const min = isHorizontal ? cfg.minWidth : cfg.minHeight;
    const max = isHorizontal ? cfg.maxWidth : cfg.maxHeight;
    if (min !== undefined) expect(size).toBeGreaterThanOrEqual(min - 1e-6);
    if (max !== undefined) expect(size).toBeLessThanOrEqual(max + 1e-6);
    expect(size).toBeGreaterThanOrEqual(-1e-9);
  }
});
