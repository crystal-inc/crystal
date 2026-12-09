import { describe, expect, it } from 'vitest';
import { reorderedSiblings, unmovedIds } from '../../src/diff/reorder';

describe('reorderedSiblings', () => {
  it('keeps present ids in order (first occurrence), then appends the ones left out', () => {
    expect(
      reorderedSiblings(['a', 'b', 'c', 'd'], ['c', 'ghost', 'a', 'c']),
    ).toEqual(['c', 'a', 'b', 'd']);
  });
});

describe('unmovedIds', () => {
  it('keeps the longest run already in order', () => {
    expect(
      [...unmovedIds(['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'])].sort(),
    ).toEqual(['a', 'b', 'c']);
    expect(unmovedIds(['a', 'b', 'c'], ['a', 'b', 'c']).size).toBe(3);
    expect(unmovedIds(['a', 'b', 'c'], ['c', 'b', 'a']).size).toBe(1);
    expect(unmovedIds([], []).size).toBe(0);
  });
});
