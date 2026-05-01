/**
 * fast-check arbitraries for variable-system invariants.
 * Underscore-prefixed so vitest discovery skips this file (support code).
 */
import fc from 'fast-check';
import type {
  AnyVariableValue,
  BoxShadowPart,
  ColorModifier,
  ColorSpace,
} from '../../../src/variables/types';

/** Bare variable path — letters/digits/underscore/hyphen, dot-separated. */
export const arbPath = fc
  .array(
    fc.stringMatching(/^[A-Za-z_][\w-]*$/).filter((s) => s.length > 0 && s.length < 8),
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
  fc.float({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }).map((n) => n.toFixed(2)),
  fc.constantFrom('#ff0000', '#00ff00ff', 'Inter', 'solid', 'true', 'false'),
);

/** A simple expression mixing literal numbers and references. */
export const arbExpression = fc
  .tuple(arbReferenceForm, fc.constantFrom('+', '-', '*', '/'), fc.integer({ min: 1, max: 10 }))
  .map(([ref, op, n]) => `${ref} ${op} ${n}`);

export const arbSource = fc.oneof(arbLiteralSource, arbReferenceForm, arbExpression);

const arbColorSpace: fc.Arbitrary<ColorSpace> = fc.constantFrom('srgb', 'hsl', 'lch', 'p3');

export const arbColorModifier: fc.Arbitrary<ColorModifier> = fc.oneof(
  fc.tuple(arbSource, arbColorSpace).map(
    ([value, space]): ColorModifier => ({ type: 'lighten', value, space }),
  ),
  fc.tuple(arbSource, arbColorSpace).map(
    ([value, space]): ColorModifier => ({ type: 'darken', value, space }),
  ),
  fc.tuple(arbSource, arbColorSpace).map(
    ([value, space]): ColorModifier => ({ type: 'alpha', value, space }),
  ),
  fc.tuple(arbSource, arbColorSpace, arbSource).map(
    ([value, space, color]): ColorModifier => ({ type: 'mix', value, space, color }),
  ),
);

const arbBoxShadowPart: fc.Arbitrary<BoxShadowPart> = fc
  .tuple(
    fc.constantFrom<'dropShadow' | 'innerShadow'>('dropShadow', 'innerShadow'),
    arbSource,
    arbSource,
    arbSource,
    arbSource,
    arbSource,
  )
  .map(([type, color, x, y, blur, spread]) => ({ type, color, x, y, blur, spread }));

export const arbAnyVariableValue: fc.Arbitrary<AnyVariableValue> = fc.oneof(
  // Primitive (representative subset of types)
  arbSource.map((source): AnyVariableValue => ({ type: 'dimension', source })),
  arbSource.map((source): AnyVariableValue => ({ type: 'number', source })),
  arbSource.map((source): AnyVariableValue => ({ type: 'string', source })),
  arbSource.map((source): AnyVariableValue => ({ type: 'fontFamily', source })),
  // Color with optional modifier
  fc.tuple(arbSource, fc.option(arbColorModifier, { nil: undefined })).map(
    ([source, modifier]): AnyVariableValue =>
      modifier === undefined
        ? { type: 'color', source }
        : { type: 'color', source, modifier },
  ),
  // Composite — typography (parts)
  fc.record({
    fontFamily: fc.option(arbSource, { nil: undefined }),
    fontSize: fc.option(arbSource, { nil: undefined }),
    fontWeight: fc.option(arbSource, { nil: undefined }),
  }).map((parts): AnyVariableValue => ({ type: 'typography', parts })),
  // Composite — typography (whole-source ref)
  arbReferenceForm.map((source): AnyVariableValue => ({ type: 'typography', source })),
  // Composite — border (parts)
  fc.record({
    color: fc.option(arbSource, { nil: undefined }),
    width: fc.option(arbSource, { nil: undefined }),
    style: fc.option(arbSource, { nil: undefined }),
  }).map((parts): AnyVariableValue => ({ type: 'border', parts })),
  // Composite — boxShadow (single part or array)
  arbBoxShadowPart.map((parts): AnyVariableValue => ({ type: 'boxShadow', parts })),
  fc.array(arbBoxShadowPart, { minLength: 1, maxLength: 4 }).map(
    (parts): AnyVariableValue => ({ type: 'boxShadow', parts }),
  ),
);
