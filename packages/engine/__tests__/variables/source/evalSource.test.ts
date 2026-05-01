import { describe, it, expect } from 'vitest';
import { evalSource } from '../../../src/variables/source/evalSource';
import { parseSource } from '../../../src/variables/source/parseSource';

describe('evalSource', () => {
  const ctx = {
    lookup: (path: string) => path === 'a' ? '8px' : path === 'b' ? '4' : null,
    visited: new Set<string>(),
  };

  it('evaluates literal directly', () => {
    expect(evalSource(parseSource('16px', 'dimension'), 'dimension', ctx))
      .toEqual({ ok: true, value: { type: 'dimension', value: 16, unit: 'px' } });
  });

  it('follows reference', () => {
    expect(evalSource(parseSource('{a}', 'dimension'), 'dimension', ctx))
      .toEqual({ ok: true, value: { type: 'dimension', value: 8, unit: 'px' } });
  });

  it('evaluates expression with refs', () => {
    const r = evalSource(parseSource('{b} * 2', 'number'), 'number', ctx);
    expect(r).toEqual({ ok: true, value: { type: 'dimension', value: 8, unit: null } });
  });

  it('returns error on parse-invalid source', () => {
    expect(evalSource({ kind: 'invalid', error: 'bad' }, 'dimension', ctx))
      .toEqual({ ok: false, error: 'bad' });
  });

  it('detects cycle', () => {
    const cyclicCtx = {
      lookup: (p: string) => p === 'x' ? '{y}' : p === 'y' ? '{x}' : null,
      visited: new Set<string>(),
    };
    const r = evalSource(parseSource('{x}', 'dimension'), 'dimension', cyclicCtx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/cycle/i);
  });
});
