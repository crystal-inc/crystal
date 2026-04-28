import { expectTypeOf } from 'vitest';
import type {
  ColorModifier,
  ColorSpace,
} from '../../src/variables/types';

expectTypeOf<ColorSpace>().toEqualTypeOf<'lch' | 'srgb' | 'p3' | 'hsl'>();

expectTypeOf<ColorModifier>().toMatchTypeOf<
  | { type: 'lighten' | 'darken' | 'alpha'; value: string; space: ColorSpace }
  | { type: 'mix'; value: string; space: ColorSpace; color: string }
>();
