import { describe, expect, it } from 'vitest';
import { MIXED, commonOrMixed } from '@/features/editor/core/utils/mixed';

describe('commonOrMixed', () => {
  it('returns undefined for empty ids', () => {
    expect(commonOrMixed([], () => 1)).toBeUndefined();
  });

  it('returns the value when all reads are equal', () => {
    expect(commonOrMixed(['a', 'b', 'c'], () => 42)).toBe(42);
  });

  it('returns MIXED when reads differ', () => {
    const values: Record<string, number> = { a: 1, b: 2 };
    expect(commonOrMixed(['a', 'b'], (id) => values[id])).toBe(MIXED);
  });

  it('uses provided equality predicate', () => {
    const eq = (a: { x: number }, b: { x: number }) => a.x === b.x;
    const values: Record<string, { x: number }> = { a: { x: 1 }, b: { x: 1 } };
    expect(commonOrMixed(['a', 'b'], (id) => values[id], eq)).toEqual({ x: 1 });
  });

  it('handles single-id selection without invoking eq', () => {
    expect(commonOrMixed(['only'], () => 'hello')).toBe('hello');
  });
});
