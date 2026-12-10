import { expectTypeOf, test } from 'vitest';
import type {
  ColorModifier,
  ColorSpace,
  PrimitiveTokenValue,
  CompositeTokenValue,
  TypographyParts,
  TokenValue,
} from '../../src/tokens/types';

test('token value types keep their documented shapes', () => {
  expectTypeOf<ColorSpace>().toEqualTypeOf<'lch' | 'srgb' | 'p3' | 'hsl'>();

  expectTypeOf<ColorModifier>().toEqualTypeOf<
    | {
        readonly type: 'lighten';
        readonly value: string;
        readonly space: ColorSpace;
      }
    | {
        readonly type: 'darken';
        readonly value: string;
        readonly space: ColorSpace;
      }
    | {
        readonly type: 'alpha';
        readonly value: string;
        readonly space: ColorSpace;
      }
    | {
        readonly type: 'mix';
        readonly value: string;
        readonly space: ColorSpace;
        readonly color: string;
      }
  >();

  // dimension token: source only, no modifier field allowed
  expectTypeOf({} as PrimitiveTokenValue<'dimension'>).toEqualTypeOf<{
    readonly type: 'dimension';
    readonly source: string;
    readonly modifier?: never;
  }>();

  // color token: source + optional modifier
  expectTypeOf({} as PrimitiveTokenValue<'color'>).toEqualTypeOf<{
    readonly type: 'color';
    readonly source: string;
    readonly modifier?: ColorModifier;
  }>();

  // inline composite OR composite-as-reference
  expectTypeOf({} as CompositeTokenValue<'typography'>).toMatchTypeOf<
    | { type: 'typography'; parts: TypographyParts; source?: never }
    | { type: 'typography'; source: string; parts?: never }
  >();

  // Mutual exclusion: source and parts cannot coexist
  // @ts-expect-error both source and parts must not coexist
  const _bothSourceAndParts: CompositeTokenValue<'typography'> = {
    type: 'typography',
    source: 'x',
    parts: { fontSize: '16px' },
  };

  // composite parts are FLAT STRINGS (not nested Tokens)
  expectTypeOf({} as TypographyParts['fontSize']).toEqualTypeOf<
    string | undefined
  >();

  const _dim: TokenValue = { type: 'dimension', source: '16px' };
  const _colour: TokenValue = {
    type: 'color',
    source: '#fff',
    modifier: { type: 'darken', value: '0.1', space: 'lch' },
  };
  const _typo: TokenValue = { type: 'typography', parts: { fontSize: '16px' } };
  const _typoRef: TokenValue = { type: 'typography', source: '{some.typo}' };
});
