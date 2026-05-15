import { describe, it, expect } from 'vitest';
import { deepAssign } from '../../src/utils/merge';

describe('deepAssign', () => {
  it('replaces primitives at the top level', () => {
    const target = { a: 1, b: 2 };
    deepAssign(target, { a: 99 });
    expect(target).toEqual({ a: 99, b: 2 });
  });

  it('recurses into plain objects, preserving sibling keys', () => {
    const target = { nested: { a: 1, b: 2 }, other: 'x' };
    deepAssign(target, { nested: { a: 99 } });
    expect(target).toEqual({ nested: { a: 99, b: 2 }, other: 'x' });
  });

  it('ignores undefined override values', () => {
    const target = { a: 1, b: 2 };
    deepAssign(target, { a: undefined as unknown as number });
    expect(target).toEqual({ a: 1, b: 2 });
  });

  it('replaces arrays instead of merging element-wise', () => {
    const target = { items: [1, 2, 3] };
    deepAssign(target, { items: [9] });
    expect(target).toEqual({ items: [9] });
  });

  it('returns the same target reference', () => {
    const target = { a: 1 };
    const result = deepAssign(target, { a: 2 });
    expect(result).toBe(target);
  });
});
