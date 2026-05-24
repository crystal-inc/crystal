import { describe, it, expect } from 'vitest';
import { computeRenderableChanges } from '../../src/systems/CullingSystem';

/**
 * `computeRenderableChanges(prevOff, nextOff)`:
 *   turnOff = nextOff − prevOff   (entered the off-set this frame)
 *   turnOn  = prevOff − nextOff   (left the off-set this frame)
 *
 * The CullingSystem passes (keepOn, prevKeepOn), so for its callers
 * turnOff = "left keepOn → cull" and turnOn = "entered keepOn → restore".
 * These tests pin the raw set-difference contract.
 */
describe('computeRenderableChanges', () => {
  it('flags ids that ENTERED the second set as turnOff', () => {
    const prev = new Set(['a']);
    const next = new Set(['a', 'b', 'c']);
    const { turnOff, turnOn } = computeRenderableChanges(prev, next);
    expect(turnOff.sort()).toEqual(['b', 'c']);
    expect(turnOn).toEqual([]);
  });

  it('flags ids that LEFT the second set as turnOn', () => {
    const prev = new Set(['a', 'b', 'c']);
    const next = new Set(['a']);
    const { turnOff, turnOn } = computeRenderableChanges(prev, next);
    expect(turnOff).toEqual([]);
    expect(turnOn.sort()).toEqual(['b', 'c']);
  });

  it('returns empty diffs when the sets are identical (no-change)', () => {
    const prev = new Set(['a', 'b']);
    const next = new Set(['a', 'b']);
    const { turnOff, turnOn } = computeRenderableChanges(prev, next);
    expect(turnOff).toEqual([]);
    expect(turnOn).toEqual([]);
  });

  it('handles simultaneous entries and exits', () => {
    const prev = new Set(['a', 'b']);
    const next = new Set(['b', 'c']);
    const { turnOff, turnOn } = computeRenderableChanges(prev, next);
    expect(turnOff).toEqual(['c']); // c entered next
    expect(turnOn).toEqual(['a']); // a left next
  });

  it('handles empty sets on both sides', () => {
    const { turnOff, turnOn } = computeRenderableChanges(new Set(), new Set());
    expect(turnOff).toEqual([]);
    expect(turnOn).toEqual([]);
  });

  it('treats a full clear as all-turnOn', () => {
    const prev = new Set(['a', 'b', 'c']);
    const next = new Set<string>();
    const { turnOff, turnOn } = computeRenderableChanges(prev, next);
    expect(turnOff).toEqual([]);
    expect(turnOn.sort()).toEqual(['a', 'b', 'c']);
  });
});
