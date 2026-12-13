import { fc } from '@fast-check/vitest';
import { BLEND_MODES, type BlendMode } from '../../../src/types/blend';
import type { BuiltinEffect } from '../../../src/types/effect';
import type { Fill } from '../../../src/types/fill';
import type { ColorStop, GradientPaint, Paint } from '../../../src/types/paint';
import type { RGBA } from '../../../src/types/rgba';
import { cssLinearTransform } from '../../../src/css';

/** A number on the model's 4-decimal grid in [min, max]. */
export const grid = (min: number, max: number) =>
  fc
    .integer({ min: Math.round(min * 1e4), max: Math.round(max * 1e4) })
    .map((n) => (n === 0 ? 0 : n / 1e4));

/** Any colour the model can hold: four channels on the 4-decimal grid. */
export const modelColor: fc.Arbitrary<RGBA> = fc.record({
  r: grid(0, 1),
  g: grid(0, 1),
  b: grid(0, 1),
  a: grid(0, 1),
});

/** A colour written as 8-bit channels (what hex, rgb() and names produce). */
export const byteColor = fc
  .tuple(
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 0, max: 255 }),
    fc.integer({ min: 0, max: 255 }),
  )
  .map(([r, g, b]) => ({ r, g, b }));

/**
 * Stops as the model holds them after a CSS read: sorted positions, visible
 * colours (a transparent stop takes its neighbour's colour on read, so an
 * arbitrary one need not print).
 */
const stops: fc.Arbitrary<ColorStop[]> = fc
  .array(
    fc.record({
      position: grid(0, 1),
      color: modelColor.filter((c) => c.a > 0),
    }),
    { minLength: 2, maxLength: 5 },
  )
  .map((list) =>
    list
      .sort((a, b) => a.position - b.position)
      .map((s, i) => ({ id: `s${i}`, ...s })),
  );

const point = fc.record({ x: grid(0, 1), y: grid(0, 1) });
const radius = fc.record({ x: grid(0.0001, 2), y: grid(0.0001, 2) });

/** Gradients whose shape CSS can state exactly. */
export const cssShapedGradient: fc.Arbitrary<GradientPaint> = fc.oneof(
  fc.tuple(fc.constantFrom(0, 90, 180, 270), stops).map(([angle, s]) => ({
    type: 'linear-gradient' as const,
    angle,
    stops: s,
  })),
  fc.tuple(grid(0, 359.9999), stops).map(([angle, s]) => {
    const degrees = (angle + 90) % 360;
    return {
      type: 'linear-gradient' as const,
      angle,
      stops: s,
      ...(degrees % 90 === 0 ? {} : { transform: cssLinearTransform(degrees) }),
    };
  }),
  fc.tuple(point, radius, stops).map(([center, r, s]) => ({
    type: 'radial-gradient' as const,
    center,
    radius: r,
    stops: s,
  })),
  fc.tuple(point, radius, stops).map(([center, r, s]) => ({
    type: 'diamond-gradient' as const,
    center,
    radius: r,
    stops: s,
  })),
  fc.tuple(grid(0, 359.9999), point, stops).map(([angle, center, s]) => ({
    type: 'angular-gradient' as const,
    angle,
    center,
    stops: s,
  })),
);

const blendMode: fc.Arbitrary<BlendMode | undefined> = fc.option(
  fc.constantFrom(...BLEND_MODES),
  { nil: undefined },
);

export const cssFill: fc.Arbitrary<Fill> = fc
  .record({
    paint: fc.oneof(
      modelColor.map((color): Paint => ({ type: 'solid', color })),
      cssShapedGradient,
    ),
    opacity: grid(0, 1),
    visible: fc.boolean(),
    blendMode,
  })
  .map((f) => (f.blendMode === undefined ? { ...f, blendMode: undefined } : f));

const px = grid(-500, 500);

export const cssEffect: fc.Arbitrary<BuiltinEffect> = fc.oneof(
  fc.record({
    type: fc.constantFrom('dropShadow' as const, 'innerShadow' as const),
    visible: fc.boolean(),
    color: modelColor,
    offset: fc.record({ x: px, y: px }),
    radius: grid(0, 500),
    spread: fc.option(px, { nil: undefined }),
    blendMode,
  }),
  fc.record({
    type: fc.constantFrom('blur' as const, 'backgroundBlur' as const),
    visible: fc.boolean(),
    radius: grid(0, 500),
  }),
);

/** Words a CSS-like value is assembled from, to fuzz the readers with. */
const fuzzWord = fc.oneof(
  fc.constantFrom(
    'red',
    'transparent',
    '#fff',
    '#12345678',
    'rgb(1 2 3)',
    'hsl(10 20% 30%)',
    'oklch(0.5 0.4 30)',
    'color(display-p3 1 0 0)',
    'inset',
    'hidden',
    'multiply',
    'plus-lighter',
    'at',
    'from',
    'to',
    'top',
    'left',
    'center',
    'circle',
    'ellipse',
    'closest-side',
    'farthest-corner',
    '50%',
    '-20%',
    '150%',
    '0',
    '4px',
    '-3px',
    '45deg',
    '0.25turn',
    '1e999',
    '1e308%',
    '1e308px',
    '1e308deg',
    '-1e308',
    'NaN',
    'currentColor',
    'none',
    'linear-gradient(',
    'radial-gradient(',
    'conic-gradient(',
    'diamond-gradient(',
    'blur(',
    'backdrop-blur(',
    ')',
    '(',
    ',',
    ',,',
    "'",
    '"',
    '\\',
    '{token}',
  ),
  fc.string({ maxLength: 6 }),
);

export const cssLikeText = fc
  .array(fuzzWord, { maxLength: 14 })
  .chain((words) =>
    fc
      .array(fc.constantFrom(' ', '', ', ', '('), {
        minLength: words.length,
        maxLength: words.length,
      })
      .map((seps) => words.map((w, i) => w + seps[i]).join('')),
  );
