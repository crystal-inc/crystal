import { uniformValue, perSideValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import {
  equalEffect,
  equalFill,
  equalPaint,
  equalRGBA,
  equalStroke,
} from '../src/equality';
import type { Effect } from '../src/types/effect';
import type { Fill } from '../src/types/fill';
import type { Stroke } from '../src/types/stroke';
import type {
  AngularGradientPaint,
  DiamondGradientPaint,
  ImagePaint,
  LinearGradientPaint,
  RadialGradientPaint,
  SolidPaint,
} from '../src/types/paint';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };
const RED_50 = { r: 1, g: 0, b: 0, a: 0.5 };

const solidRed: SolidPaint = { type: 'solid', color: RED };
const solidRed2: SolidPaint = {
  type: 'solid',
  color: { r: 1, g: 0, b: 0, a: 1 },
};
const solidBlue: SolidPaint = { type: 'solid', color: BLUE };

const gradStops = [
  { id: 'red', position: 0, color: RED },
  { id: 'blue', position: 1, color: BLUE },
];
const linearA: LinearGradientPaint = {
  type: 'linear-gradient',
  angle: 90,
  stops: gradStops,
};
const linearB: LinearGradientPaint = {
  type: 'linear-gradient',
  angle: 90,
  stops: gradStops,
};
const linearDiffAngle: LinearGradientPaint = {
  type: 'linear-gradient',
  angle: 45,
  stops: gradStops,
};

describe('equalRGBA', () => {
  it('returns true for identical channels', () => {
    expect(equalRGBA(RED, { r: 1, g: 0, b: 0, a: 1 })).toBe(true);
  });
  it('returns false when alpha differs', () => {
    expect(equalRGBA(RED, RED_50)).toBe(false);
  });
});

describe('equalPaint', () => {
  it('returns true for two solids with same color (different object identity)', () => {
    expect(equalPaint(solidRed, solidRed2)).toBe(true);
  });
  it('returns false when solid colors differ', () => {
    expect(equalPaint(solidRed, solidBlue)).toBe(false);
  });
  it('returns false when paint types differ', () => {
    expect(equalPaint(solidRed, linearA)).toBe(false);
  });
  it('returns true for two linear gradients with identical angle + stops', () => {
    expect(equalPaint(linearA, linearB)).toBe(true);
  });
  it('returns false when linear gradient angle differs', () => {
    expect(equalPaint(linearA, linearDiffAngle)).toBe(false);
  });
  it('returns false when stop positions differ', () => {
    const altered: LinearGradientPaint = {
      type: 'linear-gradient',
      angle: 90,
      stops: [
        { id: 'red', position: 0, color: RED },
        { id: 'blue', position: 0.5, color: BLUE },
      ],
    };
    expect(equalPaint(linearA, altered)).toBe(false);
  });
  it('returns false when stop colors differ', () => {
    const altered: LinearGradientPaint = {
      type: 'linear-gradient',
      angle: 90,
      stops: [
        { id: 'red', position: 0, color: RED },
        { id: 'blue', position: 1, color: RED },
      ],
    };
    expect(equalPaint(linearA, altered)).toBe(false);
  });
  it('treats a gradient transform as identity when absent (both-absent are equal)', () => {
    expect(equalPaint(linearA, linearB)).toBe(true);
    expect(linearA.transform).toBeUndefined();
  });
  it('returns false when one gradient carries a transform and the other does not', () => {
    const rotated: LinearGradientPaint = {
      ...linearA,
      transform: [0, -1, 1, 1, 0, 0],
    };
    expect(equalPaint(linearA, rotated)).toBe(false);
  });
  it('returns true for two gradients with the same transform, false when it differs', () => {
    const rotatedA: LinearGradientPaint = {
      ...linearA,
      transform: [0, -1, 1, 1, 0, 0],
    };
    const rotatedB: LinearGradientPaint = {
      ...linearA,
      transform: [0, -1, 1, 1, 0, 0],
    };
    const shear: LinearGradientPaint = {
      ...linearA,
      transform: [1, 0.5, 0, 0, 1, 0],
    };
    expect(equalPaint(rotatedA, rotatedB)).toBe(true);
    expect(equalPaint(rotatedA, shear)).toBe(false);
  });
  it('compares radial gradient center + radius', () => {
    const a: RadialGradientPaint = {
      type: 'radial-gradient',
      stops: gradStops,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 1, y: 1 },
    };
    const sameCenter: RadialGradientPaint = { ...a, center: { x: 0.5, y: 0.5 } };
    const diffCenter: RadialGradientPaint = { ...a, center: { x: 0.4, y: 0.5 } };
    expect(equalPaint(a, sameCenter)).toBe(true);
    expect(equalPaint(a, diffCenter)).toBe(false);
  });
  it('compares angular and diamond gradients', () => {
    const angular: AngularGradientPaint = {
      type: 'angular-gradient',
      stops: gradStops,
      center: { x: 0.5, y: 0.5 },
      angle: 0,
    };
    const angular2: AngularGradientPaint = { ...angular, angle: 90 };
    expect(equalPaint(angular, { ...angular })).toBe(true);
    expect(equalPaint(angular, angular2)).toBe(false);

    const diamond: DiamondGradientPaint = {
      type: 'diamond-gradient',
      stops: gradStops,
      center: { x: 0.5, y: 0.5 },
      radius: { x: 1, y: 1 },
    };
    expect(equalPaint(diamond, { ...diamond })).toBe(true);
    expect(equalPaint(diamond, { ...diamond, radius: { x: 0.5, y: 1 } })).toBe(false);
  });

  it('compares image paints by hash + scaleMode', () => {
    const image: ImagePaint = {
      type: 'image',
      imageHash: 'abc',
      scaleMode: 'fill',
    };
    expect(equalPaint(image, { ...image })).toBe(true);
    expect(equalPaint(image, { ...image, imageHash: 'def' })).toBe(false);
    expect(equalPaint(image, { ...image, scaleMode: 'crop' })).toBe(false);
    // Cross-kind: an image never equals a solid/gradient.
    expect(equalPaint(image, solidRed)).toBe(false);
  });

  it('compares every image-paint rendering field', () => {
    const image: ImagePaint = {
      type: 'image',
      imageHash: 'abc',
      scaleMode: 'crop',
      cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
      adjustments: { exposure: 0.2, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 },
    };
    expect(equalPaint(image, { ...image, adjustments: { ...image.adjustments! } })).toBe(true);
    expect(equalPaint(image, { ...image, cropTransform: [0.5, 0, 0.2, 0, 0.5, 0.1] })).toBe(false);
    expect(equalPaint(image, { ...image, adjustments: { ...image.adjustments!, exposure: 0.3 } })).toBe(false);
  });
});

describe('equalFill', () => {
  const baseFill: Fill = { paint: solidRed, opacity: 1, visible: true };

  it('returns true for identical fills', () => {
    expect(
      equalFill(baseFill, { paint: solidRed2, opacity: 1, visible: true }),
    ).toBe(true);
  });
  it('ignores referenceId differences', () => {
    expect(
      equalFill(
        { ...baseFill, referenceId: 'a' },
        { ...baseFill, referenceId: 'b' },
      ),
    ).toBe(true);
  });
  it('returns false when opacity differs', () => {
    expect(equalFill(baseFill, { ...baseFill, opacity: 0.5 })).toBe(false);
  });
  it('returns false when visibility differs', () => {
    expect(equalFill(baseFill, { ...baseFill, visible: false })).toBe(false);
  });
  it('returns false when blendMode differs', () => {
    expect(equalFill(baseFill, { ...baseFill, blendMode: 'multiply' })).toBe(
      false,
    );
  });
  it('returns false when paint differs', () => {
    expect(equalFill(baseFill, { ...baseFill, paint: solidBlue })).toBe(false);
  });
});

describe('equalStroke', () => {
  const baseStroke: Stroke = {
    paint: solidRed,
    weight: uniformValue(1),
    opacity: 1,
    visible: true,
    position: 'center',
  };

  it('returns true for identical strokes', () => {
    expect(equalStroke(baseStroke, { ...baseStroke })).toBe(true);
  });
  it('ignores referenceId differences', () => {
    expect(
      equalStroke(
        { ...baseStroke, referenceId: 'a' },
        { ...baseStroke, referenceId: 'b' },
      ),
    ).toBe(true);
  });
  it('returns false when weight differs', () => {
    expect(
      equalStroke(baseStroke, { ...baseStroke, weight: uniformValue(2) }),
    ).toBe(false);
  });
  it('returns false when a per-side edge differs', () => {
    const a: Stroke = {
      ...baseStroke,
      weight: perSideValue({ top: 1, right: 1, bottom: 1, left: 1 }),
    };
    const b: Stroke = {
      ...baseStroke,
      weight: perSideValue({ top: 1, right: 2, bottom: 1, left: 1 }),
    };
    expect(equalStroke(a, b)).toBe(false);
  });
  it('a uniform weight and an all-equal per-side weight are not equal', () => {
    const a: Stroke = { ...baseStroke, weight: uniformValue(1) };
    const b: Stroke = { ...baseStroke, weight: perSideValue({ top: 1, right: 1, bottom: 1, left: 1 }) };
    expect(equalStroke(a, b)).toBe(false);
  });
  it('returns false when position differs', () => {
    expect(equalStroke(baseStroke, { ...baseStroke, position: 'inside' })).toBe(
      false,
    );
  });
});

describe('equalEffect', () => {
  const shadow: Effect = {
    type: 'dropShadow',
    visible: true,
    color: RED,
    offset: { x: 1, y: 2 },
    radius: 4,
    spread: 3,
  };

  it('compares the complete rendered effect while ignoring referenceId', () => {
    expect(
      equalEffect(shadow, {
        ...shadow,
        color: { ...RED },
        offset: { x: 1, y: 2 },
        referenceId: 'other-node-handle',
      }),
    ).toBe(true);
    expect(equalEffect(shadow, { ...shadow, radius: 5 })).toBe(false);
    expect(equalEffect(shadow, { ...shadow, offset: { x: 2, y: 2 } })).toBe(
      false,
    );
    expect(equalEffect(shadow, { ...shadow, type: 'innerShadow' })).toBe(false);
  });

  it('treats a visibility flip as a change', () => {
    // Load-bearing beyond equality itself: the effect row's eye toggle emits a
    // patch that differs ONLY in `visible`, and the panel's write path drops a
    // patch equal to what is already stored. An equality that ignored the flag
    // would make showing and hiding an effect a silent no-op in the UI.
    expect(equalEffect(shadow, { ...shadow, visible: false })).toBe(false);
  });

  it('compares spread and blend mode, treating their defaults as equal', () => {
    expect(equalEffect(shadow, { ...shadow, spread: 9 })).toBe(false);
    expect(equalEffect(shadow, { ...shadow, blendMode: 'multiply' })).toBe(false);

    // An omitted value and its default are the same rendered effect — a patch
    // that only spells one of them out must not read as a change.
    const bare: Effect = { type: 'blur', visible: true, radius: 4 };
    expect(equalEffect(bare, { ...bare, spread: 0 })).toBe(true);
    expect(equalEffect(bare, { ...bare, blendMode: 'normal' })).toBe(true);
  });

  it('distinguishes a coloured effect from one with no colour at all', () => {
    expect(equalEffect(shadow, { ...shadow, color: undefined })).toBe(false);
  });
});

describe('program paint equality', () => {
  const a = { type: 'program' as const, programId: 'p', inputs: { speed: 1, tint: [1, 0, 0, 1] } };
  it('program paints equal by programId and inputs deep-equal', () => {
    expect(equalPaint(a, { ...a, inputs: { speed: 1, tint: [1, 0, 0, 1] } })).toBe(true);
  });
  it('differ when one knob differs', () => {
    expect(equalPaint(a, { ...a, inputs: { speed: 1, tint: [1, 0, 0, 0.5] } })).toBe(false);
    expect(equalPaint(a, { ...a, programId: 'q' })).toBe(false);
  });
  it('program effects compare the same way', () => {
    const e = { type: 'program' as const, programId: 'p', inputs: { speed: 1 }, visible: true };
    expect(equalEffect(e, { ...e, referenceId: 'x' })).toBe(true);
    expect(equalEffect(e, { ...e, inputs: { speed: 2 } })).toBe(false);
  });
});
