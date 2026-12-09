import { describe, it, expect } from 'vitest';
import { evalSource } from '../../../src/tokens/source/evalSource';
import { parseSource } from '../../../src/tokens/source/parseSource';

describe('evalSource', () => {
  const ctx = {
    lookup: (path: string) =>
      path === 'a'
        ? ({ kind: 'Found', source: '8px' } as const)
        : path === 'b'
          ? ({ kind: 'Found', source: '4' } as const)
          : ({ kind: 'Missing', path } as const),
    visited: new Set<string>(),
    baseFontSize: 16,
  };

  it('evaluates literal directly', () => {
    expect(
      evalSource(parseSource('16px', 'dimension'), 'dimension', ctx),
    ).toEqual({
      kind: 'Resolved',
      value: { type: 'dimension', value: 16, unit: 'px' },
    });
  });

  it('follows reference', () => {
    expect(
      evalSource(parseSource('{a}', 'dimension'), 'dimension', ctx),
    ).toEqual({
      kind: 'Resolved',
      value: { type: 'dimension', value: 8, unit: 'px' },
    });
  });

  it('evaluates expression with refs', () => {
    const r = evalSource(parseSource('{b} * 2', 'number'), 'number', ctx);
    expect(r).toEqual({
      kind: 'Resolved',
      value: { type: 'dimension', value: 8, unit: null },
    });
  });

  it('returns error on parse-invalid source', () => {
    expect(
      evalSource({ kind: 'invalid', error: 'bad' }, 'dimension', ctx),
    ).toEqual({
      kind: 'Invalid',
      reason: 'bad',
    });
  });

  it('detects cycle', () => {
    const cyclicCtx = {
      lookup: (p: string) =>
        p === 'x'
          ? ({ kind: 'Found', source: '{y}' } as const)
          : p === 'y'
            ? ({ kind: 'Found', source: '{x}' } as const)
            : ({ kind: 'Missing', path: p } as const),
      visited: new Set<string>(),
      baseFontSize: 16,
    };
    const r = evalSource(
      parseSource('{x}', 'dimension'),
      'dimension',
      cyclicCtx,
    );
    expect(r).toMatchObject({ kind: 'Cycle', path: 'x' });
  });
});
