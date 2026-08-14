import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { FRAME_CREATION_PROPERTY_FIELD_CONFIG } from '../../../../src/nodes';

it.prop([
  fc.integer({ min: 1, max: 100_000 }),
  fc.integer({ min: 1, max: 100_000 }),
])('keeps every realistic whole positive size unchanged', (width, height) => {
  expect(FRAME_CREATION_PROPERTY_FIELD_CONFIG.width.parse(width)).toBe(width);
  expect(FRAME_CREATION_PROPERTY_FIELD_CONFIG.height.parse(height)).toBe(
    height,
  );
});

it.prop([
  fc.double({
    min: Number.MIN_VALUE,
    max: 100_000,
    noNaN: true,
    noDefaultInfinity: true,
  }),
])(
  'canonicalizes every positive finite size to a positive whole extent',
  (extent) => {
    const parsed = FRAME_CREATION_PROPERTY_FIELD_CONFIG.width.parse(extent);

    expect(parsed).not.toBeNull();
    expect(Number.isInteger(parsed)).toBe(true);
    expect(parsed).toBeGreaterThanOrEqual(1);
  },
);
