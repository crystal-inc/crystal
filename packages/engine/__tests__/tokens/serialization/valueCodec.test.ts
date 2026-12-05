import { describe, expect, it } from 'vitest';
import {
  parseTokenValue,
  serializeTokenValue,
  tokensToDtcgJson,
} from '../../../src/tokens/serialization';
import type { Token, TokenValue } from '../../../src/tokens/types';

describe('DTCG value codec', () => {
  it.each<[string, TokenValue, unknown]>([
    ['opaque color', { type: 'color', source: '#ff0000' }, '#ff0000'],
    ['color with alpha', { type: 'color', source: '#0000ff80' }, '#0000ff80'],
    ['numeric dimension', { type: 'dimension', source: '16' }, 16],
    ['font family', { type: 'fontFamily', source: 'Inter' }, 'Inter'],
    [
      'reference',
      { type: 'color', source: '{color.blue.500}' },
      '{color.blue.500}',
    ],
    [
      'expression',
      { type: 'dimension', source: '{spacing.base} * 2' },
      '{spacing.base} * 2',
    ],
    [
      'expression with two references',
      { type: 'dimension', source: '{a} + {b}' },
      '{a} + {b}',
    ],
  ])('reads and writes the exact %s value', (_case, authored, wire) => {
    const parsed = parseTokenValue(wire, authored.type);
    expect(parsed).toEqual(authored);
    expect(serializeTokenValue(authored, authored.type)).toEqual(wire);
    expect(serializeTokenValue(parsed, parsed.type)).toEqual(wire);
  });

  it('writes external type aliases and the full color modifier extension', () => {
    function token(name: string, value: TokenValue): Token {
      return { name, type: value.type, value };
    }

    expect(
      tokensToDtcgJson({
        size: token('size', { type: 'fontSize', source: '16' }),
        family: token('family', { type: 'fontFamily', source: 'Inter' }),
        weight: token('weight', { type: 'fontWeight', source: 'bold' }),
        blur: token('blur', {
          type: 'effect',
          parts: { type: 'blur', radius: '4' },
        }),
        light: token('light', {
          type: 'color',
          source: '#F00',
          modifier: { type: 'lighten', value: '0.2', space: 'srgb' },
        }),
        alpha: token('alpha', {
          type: 'color',
          source: '#0000ff80',
          modifier: { type: 'alpha', value: '{opacity.muted}', space: 'srgb' },
        }),
        mixed: token('mixed', {
          type: 'color',
          source: '{color.blue.500}',
          modifier: {
            type: 'mix',
            value: '0.5',
            space: 'srgb',
            color: '{brand.base}',
          },
        }),
      }),
    ).toEqual({
      size: { $type: 'fontSizes', $value: 16 },
      family: { $type: 'fontFamilies', $value: 'Inter' },
      weight: { $type: 'fontWeights', $value: 'bold' },
      blur: { $type: 'effect', $value: { type: 'blur', radius: 4 } },
      light: {
        $type: 'color',
        $value: '#ff0000',
        $extensions: {
          designer: { modify: { type: 'lighten', value: 0.2, space: 'srgb' } },
        },
      },
      alpha: {
        $type: 'color',
        $value: '#0000ff80',
        $extensions: {
          designer: {
            modify: { type: 'alpha', value: '{opacity.muted}', space: 'srgb' },
          },
        },
      },
      mixed: {
        $type: 'color',
        $value: '{color.blue.500}',
        $extensions: {
          designer: {
            modify: {
              type: 'mix',
              value: 0.5,
              space: 'srgb',
              color: '{brand.base}',
            },
          },
        },
      },
    });
  });
});
