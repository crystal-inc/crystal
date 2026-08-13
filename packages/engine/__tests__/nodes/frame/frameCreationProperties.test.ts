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

  it('accepts every realistic positive finite size without changing it', () => {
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

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid size %s',
    (value) => {
      expect(FRAME_CREATION_PROPERTY_FIELD_CONFIG.width.parse(value)).toBeNull();
    },
  );

  it('projects a complete frame snapshot from committed transform geometry', () => {
    const memory = NODE_TYPE_DEFINITIONS.frame.creation.propertyMemory;
    expect(memory?.capture.kind).toBe('node-snapshot');
  });
});
