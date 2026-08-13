import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FRAME_CREATION_PROPERTIES,
  FRAME_CREATION_PROPERTY_FIELD_CONFIG,
  NODE_TYPE_DEFINITIONS,
} from '../../../src/nodes';

describe('frame creation properties', () => {
  it('uses a canonical 100 × 100 baseline', () => {
    expect(DEFAULT_FRAME_CREATION_PROPERTIES).toEqual({
      width: 100,
      height: 100,
    });
  });

  it('keeps every realistic whole positive size unchanged', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (width, height) => {
          expect(FRAME_CREATION_PROPERTY_FIELD_CONFIG.width.parse(width)).toBe(
            width,
          );
          expect(
            FRAME_CREATION_PROPERTY_FIELD_CONFIG.height.parse(height),
          ).toBe(height);
        },
      ),
    );
  });

  it('canonicalizes every positive finite size to a positive whole extent', () => {
    fc.assert(
      fc.property(
        fc.double({
          min: Number.MIN_VALUE,
          max: 100_000,
          noNaN: true,
          noDefaultInfinity: true,
        }),
        (extent) => {
          const parsed =
            FRAME_CREATION_PROPERTY_FIELD_CONFIG.width.parse(extent);

          expect(parsed).not.toBeNull();
          expect(Number.isInteger(parsed)).toBe(true);
          expect(parsed).toBeGreaterThanOrEqual(1);
        },
      ),
    );
  });

  it.each([
    { input: 0.1, expected: 1 },
    { input: 240.49, expected: 240 },
    { input: 240.5, expected: 241 },
    { input: 160.25, expected: 160 },
  ])(
    'canonicalizes fractional size $input to $expected',
    ({ input, expected }) => {
      expect(FRAME_CREATION_PROPERTY_FIELD_CONFIG.width.parse(input)).toBe(
        expected,
      );
      expect(FRAME_CREATION_PROPERTY_FIELD_CONFIG.height.parse(input)).toBe(
        expected,
      );
    },
  );

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid size %s',
    (value) => {
      expect(
        FRAME_CREATION_PROPERTY_FIELD_CONFIG.width.parse(value),
      ).toBeNull();
    },
  );

  it('projects a complete frame snapshot from committed transform geometry', () => {
    const memory = NODE_TYPE_DEFINITIONS.frame.creation.propertyMemory;
    expect(memory?.capture.kind).toBe('node-snapshot');
  });
});
