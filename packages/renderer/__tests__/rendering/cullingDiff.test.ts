import { describe, it, expect } from 'vitest';
import { diffSets } from '../../src/rendering/CullingRenderer';

/**
 * `diffSets(prev, next)`:
 *   entered = next − prev   (joined the set this frame)
 *   exited  = prev − next   (left the set this frame)
 *
 * The CullingRenderer passes (prevKeepOn, keepOn), so for its callers
 * `entered` = "joined keepOn → restore renderable" and `exited` = "left keepOn
 * → cull". These tests pin the raw set-difference contract.
 */
describe('diffSets', () => {
  it('flags ids added in next as entered', () => {
    const prev = new Set(['a']);
    const next = new Set(['a', 'b', 'c']);
    const { entered, exited } = diffSets(prev, next);
    expect(entered.sort()).toEqual(['b', 'c']);
    expect(exited).toEqual([]);
  });

  it('flags ids removed in next as exited', () => {
    const prev = new Set(['a', 'b', 'c']);
    const next = new Set(['a']);
    const { entered, exited } = diffSets(prev, next);
    expect(entered).toEqual([]);
    expect(exited.sort()).toEqual(['b', 'c']);
  });

  it('returns empty diffs when the sets are identical (no-change)', () => {
    const prev = new Set(['a', 'b']);
    const next = new Set(['a', 'b']);
    const { entered, exited } = diffSets(prev, next);
    expect(entered).toEqual([]);
    expect(exited).toEqual([]);
  });

  it('handles simultaneous entries and exits', () => {
    const prev = new Set(['a', 'b']);
    const next = new Set(['b', 'c']);
    const { entered, exited } = diffSets(prev, next);
    expect(entered).toEqual(['c']); // c joined next
    expect(exited).toEqual(['a']); // a left next
  });

  it('handles empty sets on both sides', () => {
    const { entered, exited } = diffSets(new Set(), new Set());
    expect(entered).toEqual([]);
    expect(exited).toEqual([]);
  });

  it('treats a full clear as all-exited', () => {
    const prev = new Set(['a', 'b', 'c']);
    const next = new Set<string>();
    const { entered, exited } = diffSets(prev, next);
    expect(entered).toEqual([]);
    expect(exited.sort()).toEqual(['a', 'b', 'c']);
  });

  it('treats a fresh fill (empty prev) as all-entered', () => {
    const prev = new Set<string>();
    const next = new Set(['a', 'b']);
    const { entered, exited } = diffSets(prev, next);
    expect(entered.sort()).toEqual(['a', 'b']);
    expect(exited).toEqual([]);
  });
});
