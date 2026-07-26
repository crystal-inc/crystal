import { describe, expect, it } from 'vitest';
import { resolveFromContext } from '../../../src/variables/resolution/references';
import type { AnyVariableValue, Variable, VariableType } from '../../../src/variables/types';

const num = (name: string, source: string): Variable => ({
  name,
  type: 'number',
  value: { type: 'number', source },
});

/** Build a context holding one literal plus `depth` aliases chained onto it. */
function chainedContext(depth: number): Map<string, Variable> {
  const context = new Map<string, Variable>();
  context.set('base', num('base', '1'));
  for (let i = 0; i < depth; i += 1) {
    const target = i === 0 ? 'base' : `alias${i - 1}`;
    context.set(`alias${i}`, num(`alias${i}`, `{${target}}`));
  }
  return context;
}

describe('resolveFromContext — deep alias chains', () => {
  it('resolves a short chain', () => {
    const context = chainedContext(3);
    const result = resolveFromContext('alias2', context);
    expect(result.kind).toBe('Resolved');
  });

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
    const context = new Map<string, Variable>([
      ['a', num('a', '{b}')],
      ['b', num('b', '{a}')],
    ]);

    const result = resolveFromContext('a', context);
    expect(result.kind).toBe('Cycle');
    if (result.kind === 'Cycle') {
      expect(result.cycle).toContain('a');
      expect(result.cycle).toContain('b');
    }
  });

  it('does not leak state between sibling branches', () => {
    // `shared` is referenced by two independent aliases. If the visited set is not
    // properly unwound after the first branch, the second wrongly reports a cycle.
    const context = new Map<string, Variable>([
      ['shared', num('shared', '2')],
      ['left', num('left', '{shared}')],
      ['right', num('right', '{shared}')],
      ['root', num('root', '{left} + {right}')],
    ]);

    const result = resolveFromContext('root', context);
    expect(result.kind).toBe('Resolved');
    if (result.kind === 'Resolved') expect(result.value).toBe(4);
  });

  it('keeps a memo scoped to the context it was built for', () => {
    const light = new Map<string, Variable>([
      ['token', num('token', '1')],
      ['alias', num('alias', '{token}')],
    ]);
    const dark = new Map<string, Variable>([
      ['token', num('token', '2')],
      ['alias', num('alias', '{token}')],
    ]);

    const lightMemo = new Map();
    const darkMemo = new Map();

    const lightResult = resolveFromContext('alias', light, undefined, lightMemo);
    const darkResult = resolveFromContext('alias', dark, undefined, darkMemo);

    expect(lightResult.kind === 'Resolved' && lightResult.value).toBe(1);
    expect(darkResult.kind === 'Resolved' && darkResult.value).toBe(2);
  });
});

describe('resolveFromContext — memo equivalence', () => {
  /** Resolve `alias` twice: once cold, once with `base` already memoized. */
  function bothWays(base: Variable, alias: Variable) {
    const context = new Map<string, Variable>([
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

  const literal = (type: VariableType, source: string): Variable => ({
    name: type,
    type,
    value: { type, source } as AnyVariableValue,
  });
  const alias = (type: VariableType): Variable => ({
    name: `alias-${type}`,
    type,
    value: { type, source: '{base}' } as AnyVariableValue,
  });

  it.each([
    ['number', '12'],
    ['dimension', '2rem'],
    ['fontSize', '50%'],
    ['opacity', '0.5'],
    ['color', '#336699'],
    ['boolean', 'true'],
    ['string', 'hello'],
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
    const { cold, warm } = bothWays(literal('string', '12'), alias('number'));
    expect(warm).toEqual(cold);
  });

  it('agrees when the referenced variable carries a colour modifier', () => {
    // Following a reference never applies the referenced variable's own
    // modifier, but `resolveFromContext` does — the memo must not replay it.
    const base: Variable = {
      name: 'base',
      type: 'color',
      value: {
        type: 'color',
        source: '#336699',
        modifier: { type: 'lighten', space: 'srgb', value: '0.5' },
      } as AnyVariableValue,
    };
    const { cold, warm } = bothWays(base, alias('color'));
    expect(cold.kind).toBe('Resolved');
    expect(warm).toEqual(cold);
  });

  it('agrees for an expression referencing a memoized path', () => {
    const context = new Map<string, Variable>([
      ['base', literal('number', '8')],
      ['sum', literal('number', '{base} * 2 + {base}')],
    ]);
    const memo = new Map();
    resolveFromContext('base', context, undefined, memo);
    expect(resolveFromContext('sum', context, undefined, memo)).toEqual(
      resolveFromContext('sum', context),
    );
  });
});
