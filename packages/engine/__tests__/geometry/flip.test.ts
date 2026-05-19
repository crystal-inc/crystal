import { describe, it, expect } from 'vitest';
import { flipTransform } from '../../src/geometry/flip';

describe('flipTransform — horizontal axis', () => {
  it('toggles flipHorizontal, leaves rotation untouched', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: 0 });
    expect(flipTransform({ flipHorizontal: true, rotation: 0 }, 'horizontal'))
      .toEqual({ flipHorizontal: false, rotation: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 45 }, 'horizontal'))
      .toEqual({ flipHorizontal: true, rotation: 45 });
  });
});

describe('flipTransform — vertical axis', () => {
  it('toggles flipHorizontal AND adds 180° (mod 360)', () => {
    expect(flipTransform({ flipHorizontal: false, rotation: 0 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 180 });
    expect(flipTransform({ flipHorizontal: true, rotation: 0 }, 'vertical'))
      .toEqual({ flipHorizontal: false, rotation: 180 });
    expect(flipTransform({ flipHorizontal: false, rotation: 180 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 0 });
    expect(flipTransform({ flipHorizontal: false, rotation: 45 }, 'vertical'))
      .toEqual({ flipHorizontal: true, rotation: 225 });
  });
});

describe('flipTransform — identities', () => {
  it('flipping twice along the same axis returns to identity', () => {
    const start = { flipHorizontal: false, rotation: 30 };
    const onceH = flipTransform(start, 'horizontal');
    const twiceH = flipTransform(onceH, 'horizontal');
    expect(twiceH).toEqual(start);

    const onceV = flipTransform(start, 'vertical');
    const twiceV = flipTransform(onceV, 'vertical');
    // After 2× vertical: flipH back to original, rotation += 360 ≡ original mod 360.
    expect(twiceV.flipHorizontal).toBe(start.flipHorizontal);
    expect(((twiceV.rotation - start.rotation) % 360 + 360) % 360).toBe(0);
  });

  it('flipH ∘ flipV is equivalent to rotation(180°) — the canonical 2D identity', () => {
    const start = { flipHorizontal: false, rotation: 0 };
    const result = flipTransform(flipTransform(start, 'horizontal'), 'vertical');
    expect(result).toEqual({ flipHorizontal: false, rotation: 180 });
  });
});
