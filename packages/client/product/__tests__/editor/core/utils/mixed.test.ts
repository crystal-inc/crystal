import { describe, expect, it, vi } from 'vitest';
import {
  MIXED,
  commonOrMixed,
  isMixed,
  reduceToMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';

describe('commonOrMixed', () => {
  it('reads only the prefix needed to decide mixed values from selected targets', () => {
    const targets = Array.from({ length: 10_000 }, (_, index) => ({
      value: index,
    }));
    const read = vi.fn((target: { value: number }) => target.value);
    expect(commonOrMixed(targets, read)).toBe(MIXED);
    expect(read).toHaveBeenCalledTimes(2);

    read.mockClear();
    const readAlreadyMixed = (target: { value: number }): WithMixed<number> =>
      target === targets[0] ? MIXED : read(target);
    const eq = vi.fn((a: number, b: number) => a === b);
    expect(commonOrMixed(targets, readAlreadyMixed, eq)).toBe(MIXED);
    expect(read).not.toHaveBeenCalled();
    expect(eq).not.toHaveBeenCalled();
  });

  it('reads every target when all values match, including a different final value', () => {
    const targets = Array.from({ length: 10_000 }, () => ({ value: 42 }));
    const read = vi.fn((target: { value: number }) => target.value);
    expect(commonOrMixed(targets, read)).toBe(42);
    expect(read).toHaveBeenCalledTimes(targets.length);
    targets.at(-1)!.value = 43;
    read.mockClear();
    expect(commonOrMixed(targets, read)).toBe(MIXED);
    expect(read).toHaveBeenCalledTimes(targets.length);
  });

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
    expect(commonOrMixed(['a', 'b'], (id: string) => values[id]!, eq)).toEqual({
      x: 1,
    });
  });

  it('handles single-id selection without invoking eq', () => {
    expect(commonOrMixed(['only'], () => 'hello')).toBe('hello');
  });
});

describe('isMixed', () => {
  it('returns true for MIXED', () => {
    expect(isMixed(MIXED)).toBe(true);
  });

  it('returns false for concrete values', () => {
    expect(isMixed(42)).toBe(false);
    expect(isMixed('hi')).toBe(false);
    expect(isMixed(undefined)).toBe(false);
  });
});

describe('reduceToMixed', () => {
  it('returns fallback for empty input', () => {
    expect(reduceToMixed<number>([], 99)).toBe(99);
  });

  it('returns the lone value for a single-element input', () => {
    expect(reduceToMixed<number>([42], 0)).toBe(42);
  });

  it('passes MIXED through when the only element is MIXED', () => {
    expect(reduceToMixed<number>([MIXED], 0)).toBe(MIXED);
  });

  it('returns the common value when every element matches', () => {
    expect(reduceToMixed<number>([16, 16, 16], 0)).toBe(16);
  });

  it('returns MIXED when values differ', () => {
    expect(reduceToMixed<number>([16, 18], 0)).toBe(MIXED);
  });

  it('short-circuits to MIXED when any element is MIXED', () => {
    expect(reduceToMixed<number>([16, MIXED, 16], 0)).toBe(MIXED);
    expect(reduceToMixed<number>([MIXED, MIXED], 0)).toBe(MIXED);
  });

  it('uses the provided eq predicate for structural values', () => {
    const eq = (
      a: { unit: string; value?: number },
      b: { unit: string; value?: number },
    ) => a.unit === b.unit && a.value === b.value;
    expect(
      reduceToMixed(
        [
          { unit: 'px', value: 16 },
          { unit: 'px', value: 16 },
        ],
        { unit: 'px' as const, value: 0 },
        eq,
      ),
    ).toEqual({ unit: 'px', value: 16 });
    expect(
      reduceToMixed(
        [
          { unit: 'px', value: 16 },
          { unit: 'px', value: 18 },
        ],
        { unit: 'px' as const, value: 0 },
        eq,
      ),
    ).toBe(MIXED);
  });

  it('composes — cross-list reduction of within-list MIXED inputs propagates', () => {
    // Simulates the text panel: per-node within-doc reduction → cross-node reduction.
    const nodeA = reduceToMixed<number>([16, 16], 0); // → 16
    const nodeB = reduceToMixed<number>([18, 20], 0); // → MIXED (within-node)
    const nodeC = reduceToMixed<number>([16], 0); // → 16
    expect(reduceToMixed<number>([nodeA, nodeB, nodeC], 0)).toBe(MIXED);

    // Annotated: a bare array literal widens `typeof MIXED` to `symbol`.
    const all16: WithMixed<number>[] = [
      reduceToMixed<number>([16, 16], 0),
      reduceToMixed<number>([16], 0),
    ];
    expect(reduceToMixed<number>(all16, 0)).toBe(16);
  });
});

describe('valueOrFallback', () => {
  it('returns the value when concrete', () => {
    expect(valueOrFallback(42, 0)).toBe(42);
  });

  it('returns fallback for MIXED', () => {
    expect(valueOrFallback<number>(MIXED, 99)).toBe(99);
  });

  it('returns fallback for undefined', () => {
    expect(valueOrFallback<number>(undefined, 7)).toBe(7);
  });
});
