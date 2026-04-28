import { expectTypeOf } from 'vitest';
import type {
  ColorModifier,
  ColorSpace,
  PrimitiveToken,
  CompositeToken,
  TypographyParts,
} from '../../src/variables/types';

expectTypeOf<ColorSpace>().toEqualTypeOf<'lch' | 'srgb' | 'p3' | 'hsl'>();

expectTypeOf<ColorModifier>().toMatchTypeOf<
  | { type: 'lighten' | 'darken' | 'alpha'; value: string; space: ColorSpace }
  | { type: 'mix'; value: string; space: ColorSpace; color: string }
>();

// dimension token: source only, no modifier field allowed
expectTypeOf({} as PrimitiveToken<'dimension'>).toEqualTypeOf<{
  type: 'dimension';
  source: string;
  modifier?: never;
}>();

// color token: source + optional modifier
expectTypeOf({} as PrimitiveToken<'color'>).toEqualTypeOf<{
  type: 'color';
  source: string;
  modifier?: ColorModifier;
}>();

// inline composite OR composite-as-reference
expectTypeOf({} as CompositeToken<'typography'>).toMatchTypeOf<
  | { type: 'typography'; parts: TypographyParts; source?: never }
  | { type: 'typography'; source: string; parts?: never }
>();

// composite parts are FLAT STRINGS (not nested Tokens)
expectTypeOf({} as TypographyParts['fontSize']).toEqualTypeOf<string | undefined>();
