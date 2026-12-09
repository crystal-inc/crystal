import { describe, expect, it } from 'vitest';
import {
  resolveFromContext,
  resolveTokenSource,
  type TokenResolutionMemo,
} from '../../../src/tokens/resolution/references';
import { makeEvalContext } from '../../../src/tokens/resolution/context';
import type { TokenValue, Token, TokenType } from '../../../src/tokens/types';

const num = (name: string, source: string): Token => ({
  name,
  type: 'number',
  value: { type: 'number', source },
});

/** Build a context holding one literal plus `depth` aliases chained onto it. */
function chainedContext(depth: number): Map<string, Token> {
  const context = new Map<string, Token>();
  context.set('base', num('base', '1'));
  for (let i = 0; i < depth; i += 1) {
    const target = i === 0 ? 'base' : `alias${i - 1}`;
    context.set(`alias${i}`, num(`alias${i}`, `{${target}}`));
  }
  return context;
}

describe('resolveFromContext — deep alias chains', () => {
  it('resolves a 5000-deep chain without quadratic blowup', () => {
    const context = chainedContext(5000);
    const started = performance.now();
    const result = resolveFromContext('alias4999', context);
    const elapsedMs = performance.now() - started;
    expect(result.kind).toBe('Resolved');
    // A quadratic implementation takes minutes here; a linear one is well under a second.
    expect(elapsedMs).toBeLessThan(2000);
  }, 30_000);

  it('still reports a cycle, with the cycle path', () => {
    const context = new Map<string, Token>([
      ['a', num('a', '{b}')],
      ['b', num('b', '{a}')],
      ['expr', num('expr', '{alias} + 1')],
      ['alias', num('alias', '{expr}')],
    ]);

    const result = resolveFromContext('a', context);
    expect(result.kind).toBe('Cycle');
    if (result.kind === 'Cycle') {
      expect(result.cycle).toContain('a');
      expect(result.cycle).toContain('b');
    }
    expect(resolveFromContext('expr', context).kind).toBe('Cycle');
  });

  it('does not leak state between sibling branches', () => {
    // `shared` is referenced by two independent aliases. If the visited set is not
    // properly unwound after the first branch, the second wrongly reports a cycle.
    const context = new Map<string, Token>([
      ['shared', num('shared', '2')],
      ['left', num('left', '{shared}')],
      ['right', num('right', '{shared}')],
      ['root', num('root', '{left} + {right}')],
      ['direct', num('direct', '{shared} + {shared}')],
    ]);

    const result = resolveFromContext('root', context);
    expect(result.kind).toBe('Resolved');
    if (result.kind === 'Resolved') expect(result.value).toBe(4);
    expect(resolveFromContext('direct', context)).toEqual({
      kind: 'Resolved',
      value: 4,
    });
  });

  it('keeps a memo scoped to the context it was built for', () => {
    const light = new Map<string, Token>([
      ['token', num('token', '1')],
      ['alias', num('alias', '{token}')],
    ]);
    const dark = new Map<string, Token>([
      ['token', num('token', '2')],
      ['alias', num('alias', '{token}')],
    ]);

    const lightMemo = new Map();
    const darkMemo = new Map();

    const lightResult = resolveFromContext(
      'alias',
      light,
      undefined,
      lightMemo,
    );
    const darkResult = resolveFromContext('alias', dark, undefined, darkMemo);

    expect(lightResult.kind === 'Resolved' && lightResult.value).toBe(1);
    expect(darkResult.kind === 'Resolved' && darkResult.value).toBe(2);
  });
});

describe('resolveFromContext — memo equivalence', () => {
  /** Resolve `alias` twice: once cold, once with `base` already memoized. */
  function bothWays(base: Token, alias: Token) {
    const context = new Map<string, Token>([
      ['base', base],
      ['alias', alias],
    ]);
    const memo = new Map();
    resolveFromContext('base', context, undefined, memo);
    return {
      cold: resolveFromContext('alias', context),
      warm: resolveFromContext('alias', context, undefined, memo),
    };
  }

  const literal = (type: TokenType, source: string): Token => ({
    name: type,
    type,
    value: { type, source } as TokenValue,
  });
  const alias = (type: TokenType): Token => ({
    name: `alias-${type}`,
    type,
    value: { type, source: '{base}' } as TokenValue,
  });

  it.each([
    ['number', '12'],
    ['dimension', '2rem'],
    ['fontSize', '50%'],
    ['opacity', '0.5'],
    ['color', '#336699'],
    ['fontFamily', 'Inter'],
    ['fontWeight', '700'],
    ['textCase', 'upper'],
    ['textDecoration', 'underline'],
  ] as const)('agrees for a %s alias', (type, source) => {
    const { cold, warm } = bothWays(literal(type, source), alias(type));
    expect(cold.kind).toBe('Resolved');
    expect(warm).toEqual(cold);
  });

  it('agrees when the alias types differ from the referenced type', () => {
    // The memo was computed under `base`'s declared type, so a mismatched
    // request must fall back to the uncached walk rather than replay it.
    const { cold, warm } = bothWays(
      literal('fontFamily', '12'),
      alias('number'),
    );
    expect(warm).toEqual(cold);
  });

  it('agrees when the referenced token carries a colour modifier', () => {
    // Following a reference never applies the referenced token's own
    // modifier, but `resolveFromContext` does — the memo must not replay it.
    const base: Token = {
      name: 'base',
      type: 'color',
      value: {
        type: 'color',
        source: '#336699',
        modifier: { type: 'lighten', space: 'srgb', value: '0.5' },
      } as TokenValue,
    };
    const { cold, warm } = bothWays(base, alias('color'));
    expect(cold.kind).toBe('Resolved');
    expect(warm).toEqual(cold);
  });

  it('agrees for an expression referencing a memoized path', () => {
    const context = new Map<string, Token>([
      ['base', literal('number', '8')],
      ['sum', literal('number', '$base * 2 + { base }')],
    ]);
    const memo = new Map();
    resolveFromContext('base', context, undefined, memo);
    const result = resolveFromContext('sum', context);
    expect(result).toEqual({ kind: 'Resolved', value: 24 });
    expect(resolveFromContext('sum', context, undefined, memo)).toEqual(result);
  });
});

describe('resolveFromContext — memo replay is structurally identical', () => {
  const declared = (type: TokenType, source: string): Token => ({
    name: 'base',
    type,
    value: { type, source } as TokenValue,
  });

  /**
   * The raw `ParsedLiteral` a reference hop to `{base}` produces, cold and with
   * `base` already memoized. This is the shape `evalSource` / `resolveTokenSource`
   * hand to their callers — the memo must not change it.
   */
  function hopLiterals(base: Token, requestedType: TokenType) {
    const context = new Map<string, Token>([['base', base]]);
    const cold = resolveTokenSource(
      '{base}',
      requestedType,
      makeEvalContext(context, new Set<string>()),
    );
    const memo: TokenResolutionMemo = new Map();
    resolveFromContext('base', context, undefined, memo);
    const warm = resolveTokenSource(
      '{base}',
      requestedType,
      makeEvalContext(context, new Set<string>(), memo),
    );
    return { cold, warm, memo };
  }

  it('keeps a rem dimension tagged rem, not px', () => {
    // The regression this pins: reconstructing the literal from the memoized
    // ResolvedValue would yield { value: 32, unit: 'px' } — observationally
    // equal after narrowing, structurally different to anyone reading `.unit`.
    const { cold, warm } = hopLiterals(
      declared('dimension', '2rem'),
      'dimension',
    );
    expect(cold).toEqual({
      kind: 'Resolved',
      value: { type: 'dimension', value: 2, unit: 'rem' },
    });
    expect(warm).toStrictEqual(cold);
  });

  it.each([
    ['1.5em', 'dimension'],
    ['120%', 'dimension'],
    ['-0.5%', 'letterSpacing'],
    ['16px', 'fontSize'],
    ['24', 'spacing'],
    ['#336699', 'color'],
    ['Inter', 'fontFamily'],
    ['700', 'fontWeight'],
    ['bold', 'fontWeight'],
    ['upper', 'textCase'],
  ] as const)('replays "%s" (%s) with an identical literal', (source, type) => {
    const { cold, warm } = hopLiterals(declared(type, source), type);
    expect(cold.kind).toBe('Resolved');
    expect(warm).toStrictEqual(cold);
  });

  it('stores no replay literal when the result is not that literal', () => {
    // A colour carrying its own modifier resolves to the MODIFIED colour while
    // its literal still holds the unmodified one. Caching both would break the
    // entry's "result is this literal resolved" invariant, so the entry is
    // stored without a literal and the hop falls back to the real walk.
    const modified: Token = {
      name: 'base',
      type: 'color',
      value: {
        type: 'color',
        source: '#336699',
        modifier: { type: 'lighten', space: 'srgb', value: '0.5' },
      } as TokenValue,
    };
    const { cold, warm, memo } = hopLiterals(modified, 'color');
    expect(memo.get('base')?.result.kind).toBe('Resolved');
    expect(memo.get('base')?.replay).toBeUndefined();
    expect(warm).toStrictEqual(cold);
  });

  it('does not replay a literal parsed under a different type', () => {
    const { cold, warm, memo } = hopLiterals(
      declared('fontWeight', '700'),
      'number',
    );
    expect(memo.get('base')?.replay?.type).toBe('fontWeight');
    // Requested as a number, the hop must re-parse rather than hand back the
    // fontWeight-tagged literal.
    expect(warm).toStrictEqual(cold);
    expect(warm).toEqual({
      kind: 'Resolved',
      value: { type: 'dimension', value: 700, unit: null },
    });
  });
});

describe('resolveFromContext — memo through composite values', () => {
  const dim = (source: string): Token => ({
    name: 'dim',
    type: 'dimension',
    value: { type: 'dimension', source },
  });

  const typography = (parts: Record<string, string>): Token => ({
    name: 'typo',
    type: 'typography',
    value: { type: 'typography', parts } as TokenValue,
  });

  it('agrees for a composite whose parts reference a memoized path', () => {
    const context = new Map<string, Token>([
      ['space', dim('2rem')],
      [
        'typo',
        typography({
          fontFamily: 'Inter',
          fontSize: '{space}',
          fontWeight: '700',
          lineHeight: '{space}',
          letterSpacing: '0',
        }),
      ],
    ]);
    const memo: TokenResolutionMemo = new Map();
    resolveFromContext('space', context, undefined, memo);

    const cold = resolveFromContext('typo', context);
    const warm = resolveFromContext('typo', context, undefined, memo);
    expect(cold.kind).toBe('Resolved');
    expect(warm).toEqual(cold);
    // 2rem × the 16px base — the replayed literal must still narrow to 32.
    expect(cold.kind === 'Resolved' && cold.value).toMatchObject({
      fontSize: 32,
    });
  });

  it('agrees for a composite-as-reference chain', () => {
    const context = new Map<string, Token>([
      ['space', dim('1.5rem')],
      [
        'base',
        typography({
          fontFamily: 'Inter',
          fontSize: '{space}',
          fontWeight: '400',
          lineHeight: '{space}',
          letterSpacing: '0',
        }),
      ],
      [
        // `alias` is the whole composite by reference.
        'alias',
        {
          name: 'alias',
          type: 'typography',
          value: { type: 'typography', source: '{base}' } as TokenValue,
        },
      ],
    ]);
    const memo: TokenResolutionMemo = new Map();
    resolveFromContext('space', context, undefined, memo);
    resolveFromContext('base', context, undefined, memo);

    expect(resolveFromContext('alias', context, undefined, memo)).toEqual(
      resolveFromContext('alias', context),
    );
  });

  it('caches a composite without a replay literal', () => {
    const context = new Map<string, Token>([
      [
        'typo',
        typography({
          fontFamily: 'Inter',
          fontSize: '16',
          fontWeight: '400',
          lineHeight: '24',
          letterSpacing: '0',
        }),
      ],
      [
        'alias',
        {
          name: 'alias',
          type: 'fontFamily',
          value: { type: 'fontFamily', source: '{typo}' },
        },
      ],
    ]);
    const memo: TokenResolutionMemo = new Map();
    resolveFromContext('typo', context, undefined, memo);
    expect(memo.get('typo')?.result.kind).toBe('Resolved');
    expect(memo.get('typo')?.replay).toBeUndefined();

    // A composite has no scalar source, so a hop into it is Invalid either way.
    const cold = resolveFromContext('alias', context);
    const warm = resolveFromContext('alias', context, undefined, memo);
    expect(cold.kind).toBe('Invalid');
    expect(warm).toEqual(cold);
  });
});
