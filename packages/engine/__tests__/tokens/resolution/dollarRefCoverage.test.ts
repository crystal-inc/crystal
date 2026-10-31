/**
 * Probe: $path syntax should work everywhere {path} works.
 * Catches inline regexes that handle only one form.
 */
import { describe, it, expect } from 'vitest';
import {
  resolveTokenValue as resolveTokenValueResult,
  resolveCompositeTokenValue as resolveCompositeTokenValueResult,
} from '../../../src/tokens/resolution';
import type { Token, TokenValue, EffectPart } from '../../../src/tokens/types';
import { resolvedValue } from './_resultTestUtils';

const resolveTokenValue = (
  ...args: Parameters<typeof resolveTokenValueResult>
) => resolvedValue(resolveTokenValueResult(...args));
const resolveCompositeTokenValue = (
  ...args: Parameters<typeof resolveCompositeTokenValueResult>
) => resolvedValue(resolveCompositeTokenValueResult(...args));

function ctx(vars: Record<string, Token>): Map<string, Token> {
  return new Map(Object.entries(vars));
}
const dim = (name: string, n: number): Token => ({
  name,
  type: 'dimension',
  value: { type: 'dimension', source: String(n) },
});
const num = (name: string, n: number): Token => ({
  name,
  type: 'number',
  value: { type: 'number', source: String(n) },
});
const op = (name: string, n: number): Token => ({
  name,
  type: 'opacity',
  value: { type: 'opacity', source: String(n) },
});
const col = (name: string, hex: string): Token => ({
  name,
  type: 'color',
  value: { type: 'color', source: hex },
});

describe('$path coverage', () => {
  it('expression: $path resolves', () => {
    expect(
      resolveTokenValue(
        { type: 'number', source: '$base * 2' },
        'number',
        ctx({ base: num('base', 8) }),
      ),
    ).toBe(16);
  });

  it('expression: mixed $path and {path}', () => {
    expect(
      resolveTokenValue(
        { type: 'number', source: '$a + {b}' },
        'number',
        ctx({ a: num('a', 5), b: num('b', 7) }),
      ),
    ).toBe(12);
  });

  it('modifier.value: $path as alpha amount', () => {
    const result = resolveTokenValue(
      {
        type: 'color',
        source: '#ff0000',
        modifier: { type: 'alpha', value: '$opacity', space: 'srgb' },
      },
      'color',
      ctx({ opacity: op('opacity', 0.5) }),
    );
    expect(result).toMatchObject({ a: 0.5 });
  });

  it('modifier.color: $path for mix color', () => {
    const result = resolveTokenValue(
      {
        type: 'color',
        source: '#ff0000',
        modifier: { type: 'mix', value: '0.5', space: 'srgb', color: '$other' },
      },
      'color',
      ctx({ other: col('other', '#0000ff') }),
    );
    // mid-mix: 0.5 between red and blue → some shade
    expect(result).toBeDefined();
  });

  it('composite source ($path reference)', () => {
    const target: Token = {
      name: 'sm',
      type: 'stroke',
      value: {
        type: 'stroke',
        parts: { color: '#000', width: '1', style: 'solid' },
      },
    };
    const result = resolveCompositeTokenValue(
      { type: 'stroke', source: '$sm' } as TokenValue,
      'stroke',
      ctx({ sm: target }),
      new Set(),
    );
    expect(result).toMatchObject({ width: 1, style: 'solid' });
  });

  it('composite parts: $path in a part value', () => {
    const result = resolveCompositeTokenValue(
      {
        type: 'stroke',
        parts: { color: '#000', width: '$w', style: 'solid' },
      } as TokenValue,
      'stroke',
      ctx({ w: dim('w', 4) }),
      new Set(),
    );
    expect(result).toMatchObject({ width: 4 });
  });

  it('composite parts: $path inside an expression in a part value', () => {
    const result = resolveCompositeTokenValue(
      {
        type: 'stroke',
        parts: { color: '#000', width: '$w * 2', style: 'solid' },
      } as TokenValue,
      'stroke',
      ctx({ w: dim('w', 3) }),
      new Set(),
    );
    expect(result).toMatchObject({ width: 6 });
  });

  it('effect parts: $path in an offset', () => {
    const part: EffectPart = {
      type: 'dropShadow',
      color: '#000000',
      x: '0',
      y: '$y',
      radius: '4',
      spread: '0',
    };
    const result = resolveCompositeTokenValue(
      { type: 'effect', parts: part } as TokenValue,
      'effect',
      ctx({ y: dim('y', 8) }),
      new Set(),
    );
    expect(result).toMatchObject({ y: 8 });
  });

  it('whitespace inside braces: { path } resolves', () => {
    expect(
      resolveTokenValue(
        { type: 'number', source: '{ base } * 2' },
        'number',
        ctx({ base: num('base', 8) }),
      ),
    ).toBe(16);
  });
});
