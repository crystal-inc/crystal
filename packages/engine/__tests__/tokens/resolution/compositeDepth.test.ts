/**
 * A composite alias chain is walked, not recursed.
 *
 * The resolver's whole contract is that it is TOTAL — every input comes back as
 * one of five tagged results. A stack overflow is a throw, so it escapes that
 * contract past every caller that was told otherwise. Chain depth arrives from
 * imported JSON and no codec caps it, so it is not a depth anybody chose.
 */
import { describe, expect, it } from 'vitest';
import {
  resolveCompositeTokenValue,
  resolveTokenValue,
} from '../../../src/tokens/resolution';
import type {
  EffectPart,
  Token,
  TokenValue,
  TypographyParts,
} from '../../../src/tokens/types';

function chainOf(length: number): ReadonlyMap<string, Token> {
  const context = new Map<string, Token>();
  for (let i = 0; i < length; i += 1) {
    const isLast = i === length - 1;
    context.set(`t.${i}`, {
      name: `t${i}`,
      type: 'typography',
      value: (isLast
        ? {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontSize: '16',
              fontWeight: '400',
              lineHeight: '1.5',
              letterSpacing: '0',
            },
          }
        : { type: 'typography', source: `{t.${i + 1}}` }) as TokenValue,
    });
  }
  return context;
}

describe('composite alias chains', () => {
  it('resolves a chain far deeper than the JS stack would carry', () => {
    const context = chainOf(20_000);
    const result = resolveTokenValue(
      { type: 'typography', source: '{t.0}' } as TokenValue,
      'typography',
      context,
    );

    expect(result.kind).toBe('Resolved');
    if (result.kind !== 'Resolved') return;
    expect(result.value).toMatchObject({ fontFamily: 'Inter', fontSize: 16 });
  });

  it('still reports a cycle rather than walking forever', () => {
    const context = new Map<string, Token>([
      [
        'a',
        {
          name: 'a',
          type: 'typography',
          value: { type: 'typography', source: '{b}' } as TokenValue,
        },
      ],
      [
        'b',
        {
          name: 'b',
          type: 'typography',
          value: { type: 'typography', source: '{a}' } as TokenValue,
        },
      ],
    ]);

    expect(
      resolveTokenValue(
        { type: 'typography', source: '{a}' } as TokenValue,
        'typography',
        context,
      ).kind,
    ).toBe('Cycle');
  });

  it('leaves the borrowed visited set exactly as it found it', () => {
    const visited = new Set<string>(['sentinel']);
    resolveTokenValue(
      { type: 'typography', source: '{t.0}' } as TokenValue,
      'typography',
      chainOf(500),
      visited,
    );

    expect([...visited]).toEqual(['sentinel']);
  });
});

describe('authored composite parts', () => {
  it('resolves sibling typography parts independently and retains optional fields', () => {
    const context = new Map<string, Token>([
      [
        'size',
        {
          name: 'size',
          type: 'dimension',
          value: { type: 'dimension', source: '16' },
        },
      ],
    ]);
    const parts: TypographyParts = {
      fontFamily: 'Inter',
      fontSize: '{size}',
      fontWeight: '700',
      lineHeight: '{size}',
      letterSpacing: '-0.5px',
      paragraphSpacing: '1em',
      paragraphIndent: '2px',
      textCase: 'upper',
      textDecoration: 'underline',
    };
    const expected = {
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 700,
      lineHeight: 16,
      letterSpacing: -0.5,
      paragraphSpacing: 16,
      paragraphIndent: 2,
      textCase: 'upper',
      textDecoration: 'underline',
    };
    expect(
      resolveCompositeTokenValue(
        { type: 'typography', parts },
        'typography',
        context,
        new Set(),
      ),
    ).toEqual({ kind: 'Resolved', value: expected });
    expect(
      resolveCompositeTokenValue(
        {
          type: 'typography',
          parts: { ...parts, fontSize: '1.5rem', lineHeight: '150%' },
        },
        'typography',
        context,
        new Set(),
      ),
    ).toEqual({
      kind: 'Resolved',
      value: { ...expected, fontSize: 24, lineHeight: 1.5 },
    });
    expect(
      resolveCompositeTokenValue(
        { type: 'typography', parts: { ...parts, lineHeight: '{size} * 1.5' } },
        'typography',
        context,
        new Set(),
      ),
    ).toEqual({ kind: 'Resolved', value: { ...expected, lineHeight: 24 } });
  });

  it('resolves each shadow part even when the numeric sources share one reference', () => {
    const context = new Map<string, Token>([
      [
        'size',
        {
          name: 'size',
          type: 'dimension',
          value: { type: 'dimension', source: '4' },
        },
      ],
    ]);
    const parts: EffectPart = {
      type: 'dropShadow',
      x: '1rem',
      y: '$size',
      radius: '1.5em',
      spread: '50%',
      color: '#00000033',
    };
    const expected = {
      type: 'dropShadow',
      x: 16,
      y: 4,
      radius: 24,
      spread: 0.5,
      color: { r: 0, g: 0, b: 0, a: 0.2 },
    };
    expect(
      resolveCompositeTokenValue(
        { type: 'effect', parts },
        'effect',
        context,
        new Set(),
      ),
    ).toEqual({ kind: 'Resolved', value: expected });
    expect(
      resolveCompositeTokenValue(
        {
          type: 'effect',
          parts: { ...parts, x: '{size}', y: '{size}', radius: '{size}' },
        },
        'effect',
        context,
        new Set(),
      ),
    ).toEqual({
      kind: 'Resolved',
      value: { ...expected, x: 4, y: 4, radius: 4 },
    });
  });

  it('resolves a blur effect without shadow-only fields', () => {
    expect(
      resolveCompositeTokenValue(
        {
          type: 'effect',
          parts: { type: 'blur', radius: '4' },
        },
        'effect',
        new Map(),
        new Set(),
      ),
    ).toEqual({
      kind: 'Resolved',
      value: { type: 'blur', radius: 4 },
    });
  });

  it('preserves a referenced modifier and resolves stroke width through a composite alias', () => {
    const context = new Map<string, Token>([
      [
        'ink',
        {
          name: 'ink',
          type: 'color',
          value: {
            type: 'color',
            source: '#ff0000ff',
            modifier: { type: 'alpha', value: '25%', space: 'srgb' },
          },
        },
      ],
      [
        'alias',
        {
          name: 'alias',
          type: 'color',
          value: { type: 'color', source: '{ink}' },
        },
      ],
      [
        'size',
        {
          name: 'size',
          type: 'dimension',
          value: { type: 'dimension', source: '1.5rem' },
        },
      ],
      [
        'outline',
        {
          name: 'outline',
          type: 'stroke',
          value: {
            type: 'stroke',
            parts: { color: '{alias}', width: '$size * 2', style: 'dashed' },
          },
        },
      ],
    ]);
    expect(
      resolveTokenValue(
        {
          type: 'stroke',
          source: '$outline',
        },
        'stroke',
        context,
      ),
    ).toEqual({
      kind: 'Resolved',
      value: {
        color: { r: 1, g: 0, b: 0, a: 0.25 },
        width: 48,
        style: 'dashed',
      },
    });
    expect(
      resolveCompositeTokenValue(
        {
          type: 'stroke',
          parts: { color: '#000000ff', width: '$size', style: 'solid' },
        },
        'stroke',
        context,
        new Set(),
      ),
    ).toEqual({
      kind: 'Resolved',
      value: { color: { r: 0, g: 0, b: 0, a: 1 }, width: 24, style: 'solid' },
    });
  });
});
