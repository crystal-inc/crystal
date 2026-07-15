/**
 * Probe: $path syntax should work everywhere {path} works.
 * Catches inline regexes that handle only one form.
 */
import { describe, it, expect } from 'vitest';
import {
  resolveVariableValue as resolveVariableValueResult,
  resolveCompositeVariableValue as resolveCompositeVariableValueResult,
} from '../../../src/variables/resolution';
import type { Variable, AnyVariableValue, BoxShadowPart } from '../../../src/variables/types';
import { resolvedValue } from './_resultTestUtils';

const resolveVariableValue = (...args: Parameters<typeof resolveVariableValueResult>) =>
  resolvedValue(resolveVariableValueResult(...args));
const resolveCompositeVariableValue = (
  ...args: Parameters<typeof resolveCompositeVariableValueResult>
) => resolvedValue(resolveCompositeVariableValueResult(...args));

function ctx(vars: Record<string, Variable>): Map<string, Variable> {
  return new Map(Object.entries(vars));
}
const dim = (name: string, n: number): Variable => ({ name, type: 'dimension', value: { type: 'dimension', source: String(n) } });
const num = (name: string, n: number): Variable => ({ name, type: 'number', value: { type: 'number', source: String(n) } });
const op = (name: string, n: number): Variable => ({ name, type: 'opacity', value: { type: 'opacity', source: String(n) } });
const col = (name: string, hex: string): Variable => ({ name, type: 'color', value: { type: 'color', source: hex } });

describe('$path coverage', () => {
  it('expression: $path resolves', () => {
    expect(resolveVariableValue({ type: 'number', source: '$base * 2' }, 'number', ctx({ base: num('base', 8) }))).toBe(16);
  });

  it('expression: mixed $path and {path}', () => {
    expect(resolveVariableValue({ type: 'number', source: '$a + {b}' }, 'number', ctx({ a: num('a', 5), b: num('b', 7) }))).toBe(12);
  });

  it('modifier.value: $path as alpha amount', () => {
    const result = resolveVariableValue(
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
    const result = resolveVariableValue(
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
    const target: Variable = {
      name: 'sm',
      type: 'border',
      value: { type: 'border', parts: { color: '#000', width: '1', style: 'solid' } },
    };
    const result = resolveCompositeVariableValue(
      { type: 'border', source: '$sm' } as AnyVariableValue,
      'border',
      ctx({ sm: target }),
      new Set(),
    );
    expect(result).toMatchObject({ width: 1, style: 'solid' });
  });

  it('composite parts: $path in a part value', () => {
    const result = resolveCompositeVariableValue(
      {
        type: 'border',
        parts: { color: '#000', width: '$w', style: 'solid' },
      } as AnyVariableValue,
      'border',
      ctx({ w: dim('w', 4) }),
      new Set(),
    );
    expect(result).toMatchObject({ width: 4 });
  });

  it('composite parts: $path inside an expression in a part value', () => {
    const result = resolveCompositeVariableValue(
      {
        type: 'border',
        parts: { color: '#000', width: '$w * 2', style: 'solid' },
      } as AnyVariableValue,
      'border',
      ctx({ w: dim('w', 3) }),
      new Set(),
    );
    expect(result).toMatchObject({ width: 6 });
  });

  it('boxShadow parts: $path in array element', () => {
    const part: BoxShadowPart = {
      type: 'dropShadow',
      color: '#000000',
      x: '0',
      y: '$y',
      blur: '4',
      spread: '0',
    };
    const result = resolveCompositeVariableValue(
      { type: 'boxShadow', parts: [part] } as AnyVariableValue,
      'boxShadow',
      ctx({ y: dim('y', 8) }),
      new Set(),
    );
    expect(Array.isArray(result)).toBe(true);
    expect((result as { y: number }[])[0]).toMatchObject({ y: 8 });
  });

  it('whitespace inside braces: { path } resolves', () => {
    expect(resolveVariableValue({ type: 'number', source: '{ base } * 2' }, 'number', ctx({ base: num('base', 8) }))).toBe(16);
  });
});
