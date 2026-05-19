import { describe, it, expect } from 'vitest';
import { flipTransform } from '../../src/geometry/flip';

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
