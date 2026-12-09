import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import { clampOffscreen } from '../../../../src/overlays/drag/clampOffscreen';

const arb = {
  left: fc.integer({ min: -10000, max: 10000 }),
  top: fc.integer({ min: -10000, max: 10000 }),
  width: fc.integer({ min: 1, max: 600 }),
  height: fc.integer({ min: 1, max: 600 }),
  viewportWidth: fc.integer({ min: 700, max: 3000 }),
  viewportHeight: fc.integer({ min: 700, max: 3000 }),
  ratio: fc.constant(0.8),
};

it.prop(arb)('keeps ≥(1-ratio) of the element visible on each axis', (i) => {
  const { left, top } = clampOffscreen(i);
  const visibleX =
    Math.min(left + i.width, i.viewportWidth) - Math.max(left, 0);
  const visibleY =
    Math.min(top + i.height, i.viewportHeight) - Math.max(top, 0);
  expect(visibleX).toBeGreaterThanOrEqual(
    Math.min(i.width, i.width * (1 - i.ratio)) - 0.5,
  );
  expect(visibleY).toBeGreaterThanOrEqual(
    Math.min(i.height, i.height * (1 - i.ratio)) - 0.5,
  );
});

it.prop(arb)('is idempotent', (i) => {
  const once = clampOffscreen(i);
  const twice = clampOffscreen({ ...i, ...once });
  expect(twice).toEqual(once);
});
