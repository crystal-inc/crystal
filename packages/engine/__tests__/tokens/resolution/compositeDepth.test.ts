/**
 * A composite alias chain is walked, not recursed.
 *
 * The resolver's whole contract is that it is TOTAL — every input comes back as
 * one of five tagged results. A stack overflow is a throw, so it escapes that
 * contract past every caller that was told otherwise. Chain depth arrives from
 * imported JSON and no codec caps it, so it is not a depth anybody chose.
 */
import { describe, expect, it } from 'vitest';
import { resolveTokenValue } from '../../../src/tokens/resolution';
import type { Token, TokenValue } from '../../../src/tokens/types';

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
      ['a', { name: 'a', type: 'typography', value: { type: 'typography', source: '{b}' } as TokenValue }],
      ['b', { name: 'b', type: 'typography', value: { type: 'typography', source: '{a}' } as TokenValue }],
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
