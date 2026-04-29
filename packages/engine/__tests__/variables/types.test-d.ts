import { expectTypeOf } from 'vitest';
import type {
  ColorModifier,
  ColorSpace,
  PrimitiveVariableValue,
  CompositeVariableValue,
  TypographyParts,
  AnyVariableValue,
} from '../../src/variables/types';

expectTypeOf<ColorSpace>().toEqualTypeOf<'lch' | 'srgb' | 'p3' | 'hsl'>();

expectTypeOf<ColorModifier>().toEqualTypeOf<
  | { type: 'lighten'; value: string; space: ColorSpace }
  | { type: 'darken';  value: string; space: ColorSpace }
  | { type: 'alpha';   value: string; space: ColorSpace }
  | { type: 'mix';     value: string; space: ColorSpace; color: string }
>();

// dimension token: source only, no modifier field allowed
expectTypeOf({} as PrimitiveVariableValue<'dimension'>).toEqualTypeOf<{
  type: 'dimension';
  source: string;
  modifier?: never;
}>();

// color token: source + optional modifier
expectTypeOf({} as PrimitiveVariableValue<'color'>).toEqualTypeOf<{
  type: 'color';
  source: string;
  modifier?: ColorModifier;
}>();

// inline composite OR composite-as-reference
expectTypeOf({} as CompositeVariableValue<'typography'>).toMatchTypeOf<
  | { type: 'typography'; parts: TypographyParts; source?: never }
  | { type: 'typography'; source: string; parts?: never }
>();

// Mutual exclusion: source and parts cannot coexist
// @ts-expect-error both source and parts must not coexist
const bothSourceAndParts: CompositeVariableValue<'typography'> = {
  type: 'typography',
  source: 'x',
  parts: { fontSize: '16px' },
};

// composite parts are FLAT STRINGS (not nested Tokens)
expectTypeOf({} as TypographyParts['fontSize']).toEqualTypeOf<string | undefined>();

const dim: AnyVariableValue = { type: 'dimension', source: '16px' };
const colour: AnyVariableValue = { type: 'color', source: '#fff', modifier: { type: 'darken', value: '0.1', space: 'lch' } };
const typo: AnyVariableValue = { type: 'typography', parts: { fontSize: '16px' } };
const typoRef: AnyVariableValue = { type: 'typography', source: '{some.typo}' };
