/**
 * fast-check arbitraries for token-system invariants.
 * Underscore-prefixed so vitest discovery skips this file (support code).
 */
import fc from 'fast-check';
import type {
  TokenValue,
  EffectPart,
  ColorModifier,
  ColorSpace,
} from '../../../src/tokens/types';

/** Bare token path — letters/digits/underscore/hyphen, dot-separated. */
export const arbPath = fc
  .array(
    fc
      .stringMatching(/^[A-Za-z_][\w-]*$/)
      .filter((s) => s.length > 0 && s.length < 8),
    { minLength: 1, maxLength: 3 },
  )
  .map((segs) => segs.join('.'));

/** Wrap a path as `{path}` or `$path`. */
export const arbReferenceForm = fc
  .tuple(arbPath, fc.boolean())
  .map(([path, brace]) => (brace ? `{${path}}` : `$${path}`));

/** A literal source string with no references. */
export const arbLiteralSource = fc.oneof(
  fc.integer({ min: -100, max: 100 }).map(String),
  fc
    .float({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true })
    .map((n) => n.toFixed(2)),
  fc.constantFrom('#ff0000', '#00ff00ff', 'Inter', 'solid', 'true', 'false'),
);

/** A simple expression mixing literal numbers and references. */
export const arbExpression = fc
  .tuple(
    arbReferenceForm,
    fc.constantFrom('+', '-', '*', '/'),
    fc.integer({ min: 1, max: 10 }),
  )
  .map(([ref, op, n]) => `${ref} ${op} ${n}`);

export const arbSource = fc.oneof(
  arbLiteralSource,
  arbReferenceForm,
  arbExpression,
);

const arbColorSpace: fc.Arbitrary<ColorSpace> = fc.constantFrom(
  'srgb',
  'hsl',
  'lch',
  'p3',
);

export const arbColorModifier: fc.Arbitrary<ColorModifier> = fc.oneof(
  fc
    .tuple(arbSource, arbColorSpace)
    .map(
      ([value, space]): ColorModifier => ({ type: 'lighten', value, space }),
    ),
  fc
    .tuple(arbSource, arbColorSpace)
    .map(([value, space]): ColorModifier => ({ type: 'darken', value, space })),
  fc
    .tuple(arbSource, arbColorSpace)
    .map(([value, space]): ColorModifier => ({ type: 'alpha', value, space })),
  fc
    .tuple(arbSource, arbColorSpace, arbSource)
    .map(
      ([value, space, color]): ColorModifier => ({
        type: 'mix',
        value,
        space,
        color,
      }),
    ),
);

const arbEffectPart: fc.Arbitrary<EffectPart> = fc
  .tuple(
    fc.constantFrom<'dropShadow' | 'innerShadow'>('dropShadow', 'innerShadow'),
    arbSource,
    arbSource,
    arbSource,
    arbSource,
    arbSource,
  )
  .map(([type, color, x, y, radius, spread]) => ({
    type,
    color,
    x,
    y,
    radius,
    spread,
  }));

export const arbTokenValue: fc.Arbitrary<TokenValue> = fc.oneof(
  // Primitive (representative subset of types)
  arbSource.map((source): TokenValue => ({ type: 'dimension', source })),
  arbSource.map((source): TokenValue => ({ type: 'number', source })),
  arbSource.map((source): TokenValue => ({ type: 'fontFamily', source })),
  // Color with optional modifier
  fc
    .tuple(arbSource, fc.option(arbColorModifier, { nil: undefined }))
    .map(
      ([source, modifier]): TokenValue =>
        modifier === undefined
          ? { type: 'color', source }
          : { type: 'color', source, modifier },
    ),
  // Composite — typography (parts)
  fc
    .record({
      fontFamily: fc.option(arbSource, { nil: undefined }),
      fontSize: fc.option(arbSource, { nil: undefined }),
      fontWeight: fc.option(arbSource, { nil: undefined }),
    })
    .map((parts): TokenValue => ({ type: 'typography', parts })),
  // Composite — typography (whole-source ref)
  arbReferenceForm.map(
    (source): TokenValue => ({ type: 'typography', source }),
  ),
  // Composite — border (parts)
  fc
    .record({
      color: fc.option(arbSource, { nil: undefined }),
      width: fc.option(arbSource, { nil: undefined }),
      style: fc.option(arbSource, { nil: undefined }),
    })
    .map((parts): TokenValue => ({ type: 'stroke', parts })),
  // Composite — one effect
  arbEffectPart.map((parts): TokenValue => ({ type: 'effect', parts })),
  fc
    .tuple(
      fc.constantFrom<'blur' | 'backgroundBlur'>('blur', 'backgroundBlur'),
      arbSource,
    )
    .map(
      ([type, radius]): TokenValue => ({
        type: 'effect',
        parts: { type, radius },
      }),
    ),
);
