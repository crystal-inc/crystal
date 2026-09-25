import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  resolveConstraints,
  type ConstraintChildInput,
} from '../../../src/layout/resolveConstraints';
import type { ConstraintValue } from '../../../src/nodes/types';

const constraintValue = (): fc.Arbitrary<ConstraintValue> =>
  fc.constantFrom<ConstraintValue>('min', 'max', 'center', 'stretch', 'scale');

const size = () => fc.integer({ min: 1, max: 2000 });
const coord = () => fc.integer({ min: -500, max: 500 });
const extent = () => fc.integer({ min: 0, max: 1000 });

const childArb = (): fc.Arbitrary<ConstraintChildInput> =>
  fc.record({
    id: fc.constant('c'),
    transform: fc.record({
      x: coord(),
      y: coord(),
      width: extent(),
      height: extent(),
    }),
    constraints: fc.record({
      horizontal: constraintValue(),
      vertical: constraintValue(),
    }),
  });

it.prop([childArb(), size(), size()])(
  'oldSize === newSize is the identity for every value (no patches)',
  (child, w, h) => {
    const same = { width: w, height: h };
    const out = resolveConstraints(same, same, [child]);
    expect(out.size).toBe(0);
  },
);

it.prop([
  childArb(),
  fc.record({ width: size(), height: size() }),
  fc.record({ width: size(), height: size() }),
])('min never touches its axis', (child, oldSize, newSize) => {
  const minChild: ConstraintChildInput = {
    ...child,
    constraints: { horizontal: 'min', vertical: 'min' },
  };
  const out = resolveConstraints(oldSize, newSize, [minChild]);
  expect(out.size).toBe(0);
});

it.prop([
  fc.record({ x: coord(), y: coord(), width: extent(), height: extent() }),
  fc.record({ width: size(), height: size() }),
  fc.record({ width: size(), height: size() }),
])(
  'scale preserves the child center-ratio on each axis',
  (transform, oldSize, newSize) => {
    const scaleChild: ConstraintChildInput = {
      id: 'c',
      transform,
      constraints: { horizontal: 'scale', vertical: 'scale' },
    };
    const out = resolveConstraints(oldSize, newSize, [scaleChild]);
    const patch = out.get('c');
    // Resolve the effective new x/w (patch may omit unchanged keys).
    const nx = patch?.x ?? transform.x;
    const nw = patch?.width ?? transform.width;
    const oldCenterRatio = (transform.x + transform.width / 2) / oldSize.width;
    const newCenterRatio = (nx + nw / 2) / newSize.width;
    expect(newCenterRatio).toBeCloseTo(oldCenterRatio, 6);
  },
);

it.prop([
  constraintValue(),
  constraintValue(),
  size(),
  size(),
  coord(),
  coord(),
  extent(),
  extent(),
])(
  'horizontal and vertical constraint resolution compose independently',
  (horizontal, vertical, nextWidth, nextHeight, x, y, width, height) => {
    const oldSize = { width: 100, height: 100 };
    const transform = { x, y, width, height };
    const input = (h: ConstraintValue, v: ConstraintValue) => ({
      id: 'c',
      transform,
      constraints: { horizontal: h, vertical: v },
    });
    const combined =
      resolveConstraints(oldSize, { width: nextWidth, height: nextHeight }, [
        input(horizontal, vertical),
      ]).get('c') ?? {};
    const horizontalOnly =
      resolveConstraints(oldSize, { ...oldSize, width: nextWidth }, [
        input(horizontal, 'min'),
      ]).get('c') ?? {};
    const verticalOnly =
      resolveConstraints(oldSize, { ...oldSize, height: nextHeight }, [
        input('min', vertical),
      ]).get('c') ?? {};

    expect(combined).toEqual({ ...horizontalOnly, ...verticalOnly });
  },
);
