import { describe, expect, it } from 'vitest';
import {
  COLOR_MODIFY_EXTENSION_KEY,
  colorModifierToModify,
  internalToDtcgType,
  parseTokenValue,
  serializeTokenValue,
} from '../../../src/tokens/serialization/valueCodec';
import type { TokenValue, TokenType } from '../../../src/tokens/types';

/**
 * The per-VALUE codec, which both canonical whole-store lanes read through.
 * Its own suite lived inside the DTCG store-codec file that the contract pass
 * deleted; the store codec went, this did not, so its coverage moves here.
 */

const source = (value: TokenValue): unknown =>
  (value as { source?: unknown }).source;

describe('serializeTokenValue', () => {
  it.each<[string, TokenValue, TokenType, unknown]>([
    ['color → hex', { type: 'color', source: '#ff0000' }, 'color', '#ff0000'],
    [
      'color keeps alpha',
      { type: 'color', source: '#0000ff80' },
      'color',
      '#0000ff80',
    ],
    [
      'dimension → number',
      { type: 'dimension', source: '16' },
      'dimension',
      16,
    ],
    [
      'fontFamily → string',
      { type: 'fontFamily', source: 'Inter' },
      'fontFamily',
      'Inter',
    ],
    [
      'reference stays a reference',
      { type: 'color', source: '{color.blue.500}' },
      'color',
      '{color.blue.500}',
    ],
    [
      'expression stays verbatim',
      { type: 'dimension', source: '{spacing.base} * 2' },
      'dimension',
      '{spacing.base} * 2',
    ],
  ])('%s', (_case, value, type, expected) => {
    expect(serializeTokenValue(value, type)).toEqual(expected);
  });
});

describe('parseTokenValue', () => {
  it.each<[string, unknown, TokenType, string]>([
    ['hex → color', '#ff0000', 'color', '#ff0000'],
    ['hex8 → color', '#0000ff80', 'color', '#0000ff80'],
    ['number → dimension source string', 16, 'dimension', '16'],
    ['string → fontFamily', 'Inter', 'fontFamily', 'Inter'],
    [
      'reference → reference source',
      '{color.blue.500}',
      'color',
      '{color.blue.500}',
    ],
    [
      'expression → expression source',
      '{spacing.base} * 2',
      'dimension',
      '{spacing.base} * 2',
    ],
    [
      'two references → expression source',
      '{a} + {b}',
      'dimension',
      '{a} + {b}',
    ],
  ])('%s', (_case, input, type, expected) => {
    const parsed = parseTokenValue(input, type);
    expect(parsed.type).toBe(type);
    expect(source(parsed)).toBe(expected);
  });

  it('round-trips every case it parses', () => {
    for (const [input, type] of [
      ['#0000ff80', 'color'],
      ['Inter', 'fontFamily'],
      ['{spacing.base} * 2', 'dimension'],
    ] as const) {
      expect(serializeTokenValue(parseTokenValue(input, type), type)).toBe(
        input,
      );
    }
  });
});

describe('internalToDtcgType', () => {
  /**
   * We emit the plural spellings the DTCG ecosystem writes, so an export
   * round-trips through other tooling. Reading a foreign `$type` back is the
   * canonical standard codec's job — there is no reverse map here any more.
   */
  it.each([
    ['fontSize', 'fontSizes'],
    ['fontFamily', 'fontFamilies'],
    ['fontWeight', 'fontWeights'],
  ] as const)('emits %s as %s', (internal, dtcg) => {
    expect(internalToDtcgType(internal)).toBe(dtcg);
  });

  it('passes a type with no ecosystem alias straight through', () => {
    expect(internalToDtcgType('color')).toBe('color');
    expect(internalToDtcgType('effect')).toBe('effect');
  });
});

describe('colorModifierToModify', () => {
  it('writes lighten with its space', () => {
    expect(
      colorModifierToModify({ type: 'lighten', value: '0.2', space: 'srgb' }),
    ).toEqual({ type: 'lighten', value: 0.2, space: 'srgb' });
  });

  it('keeps a reference amount as authored rather than coercing it', () => {
    expect(
      colorModifierToModify({
        type: 'alpha',
        value: '{opacity.muted}',
        space: 'srgb',
      }),
    ).toEqual({ type: 'alpha', value: '{opacity.muted}', space: 'srgb' });
  });

  it('carries mixWith only for a mix', () => {
    expect(
      colorModifierToModify({
        type: 'mix',
        value: '0.5',
        space: 'srgb',
        color: '{brand.base}',
      }),
    ).toEqual({
      type: 'mix',
      value: 0.5,
      space: 'srgb',
      color: '{brand.base}',
    });
  });

  it('names the extension key once', () => {
    expect(COLOR_MODIFY_EXTENSION_KEY).toBe('designer');
  });
});
