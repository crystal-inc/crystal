import { describe, it, expect } from 'vitest';
import { flipTransform, visualToStoredCorner } from '../../src/geometry/flip';

describe('flipTransform — horizontal axis', () => {
  it('toggles flipHorizontal AND negates rotation', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: 0 });
    expect(flipTransform({ flipHorizontal: true, rotation: 0 }, 'horizontal'))
      .toEqual({ flipHorizontal: false, rotation: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 20 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: 340 });
    expect(flipTransform({ flipHorizontal: false, rotation: 90 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: 270 });
  });
});

describe('flipTransform — vertical axis', () => {
  it('toggles flipHorizontal AND maps rotation θ → (180° - θ) mod 360', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 180 });
    expect(flipTransform({ flipHorizontal: true, rotation: 0 }, 'vertical'))
      .toEqual({ flipHorizontal: false, rotation: 180 });
    expect(flipTransform({ flipHorizontal: false, rotation: 180 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 20 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 160 });
    expect(flipTransform({ flipHorizontal: false, rotation: 90 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 90 });
  });
});

describe('flipTransform — identities', () => {
  it('flipping twice along the same axis returns to identity', () => {
    const start = { flipHorizontal: false, rotation: 30 };
    const twiceH = flipTransform(flipTransform(start, 'horizontal'), 'horizontal');
    expect(twiceH).toEqual(start);

    const twiceV = flipTransform(flipTransform(start, 'vertical'), 'vertical');
    expect(twiceV).toEqual(start);
  });

  it('flipH ∘ flipV applied to identity (rotation 0) gives 180° rotation', () => {
    const start = { flipHorizontal: false, rotation: 0 };
    const result = flipTransform(flipTransform(start, 'horizontal'), 'vertical');
    // flipH then flipV: each toggles flipH, so back to start. Each negates
    // rotation differently; composed effect is rotation(180°).
    expect(result.flipHorizontal).toBe(false);
    expect(result.rotation).toBe(180);
  });
});

describe('visualToStoredCorner — maps a box-corner index to the stored radius index', () => {
  // Stored corner order is [TL, TR, BR, BL] = indices [0, 1, 2, 3].
  // A horizontal flip mirrors WHICH stored radius paints at each box corner
  // (the box corners themselves don't move), so visual TL ↔ stored TR, etc.
  it('is the identity when not flipped', () => {
    expect([0, 1, 2, 3].map((i) => visualToStoredCorner(i as 0 | 1 | 2 | 3, false))).toEqual([
      0, 1, 2, 3,
    ]);
  });

  it('swaps horizontal neighbours when flipped', () => {
    // visual TL(0) → stored TR(1), visual TR(1) → stored TL(0),
    // visual BR(2) → stored BL(3), visual BL(3) → stored BR(2).
    expect(visualToStoredCorner(0, true)).toBe(1);
    expect(visualToStoredCorner(1, true)).toBe(0);
    expect(visualToStoredCorner(2, true)).toBe(3);
    expect(visualToStoredCorner(3, true)).toBe(2);
  });

  it('is its own inverse (a second flip restores the original index)', () => {
    for (const i of [0, 1, 2, 3] as const) {
      expect(visualToStoredCorner(visualToStoredCorner(i, true), true)).toBe(i);
    }
  });
});
