import { describe, expect, it } from 'vitest';
import { MAX_ABS_SKEW_DEG } from '../../src/geometry/affine';
import { validateComponents } from '../../src/serialization/nativeSceneComponentValidation';

function componentsWith(transform: Record<string, unknown>) {
  return {
    transform,
    appearance: {
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'normal',
    },
  };
}

const BOX = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

describe('transform validation — skew', () => {
  it('accepts a transform carrying skew', () => {
    expect(() =>
      validateComponents(componentsWith({ ...BOX, skew: 30 }), 'node'),
    ).not.toThrow();
  });

  it('accepts a transform without skew — the field is optional', () => {
    expect(() => validateComponents(componentsWith(BOX), 'node')).not.toThrow();
  });

  // The message is pinned so this cannot pass for the wrong reason: an
  // unknown-key rejection also throws, and also names `skew`.
  it('rejects a non-numeric skew', () => {
    expect(() =>
      validateComponents(componentsWith({ ...BOX, skew: '30' }), 'node'),
    ).toThrow(/transform\.skew must be a finite number/);
  });

  it.each([
    [MAX_ABS_SKEW_DEG],
    [-MAX_ABS_SKEW_DEG],
    [MAX_ABS_SKEW_DEG + 30],
    [-(MAX_ABS_SKEW_DEG + 30)],
  ])('rejects a skew at or past the singular boundary (%s)', (skew) => {
    expect(() =>
      validateComponents(componentsWith({ ...BOX, skew }), 'node'),
    ).toThrow(/transform\.skew must be strictly between/);
  });

  it('accepts a skew just inside the singular boundary', () => {
    expect(() =>
      validateComponents(
        componentsWith({ ...BOX, skew: MAX_ABS_SKEW_DEG - 0.001 }),
        'node',
      ),
    ).not.toThrow();
  });
});
