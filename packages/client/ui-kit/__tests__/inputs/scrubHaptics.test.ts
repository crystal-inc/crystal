import { describe, expect, it } from 'vitest';
import { scrubHaptic } from '../../src/inputs/Input/hooks/scrubHaptics';

const move = (
  previous: number,
  next: number,
  extra: Partial<Parameters<typeof scrubHaptic>[0]> = {},
) => scrubHaptic({ previous, next, limited: false, wasLimited: false, ...extra });

describe('scrubHaptic', () => {
  it('ticks when the shown value changes and stays silent when it does not', () => {
    expect(move(10, 11)).toBe('tick');
    expect(move(10, 9)).toBe('tick');
    expect(move(10, 10)).toBeNull();
  });

  it('marks reaching a limit once, not every move held against it', () => {
    expect(move(99, 100, { limited: true })).toBe('limit');
    expect(move(100, 100, { limited: true, wasLimited: true })).toBeNull();
    expect(move(100, 99, { wasLimited: true })).toBe('tick');
  });

  it('marks landing on or passing a detent in either direction', () => {
    const detentEvery = 45;
    expect(move(40, 45, { detentEvery })).toBe('detent');
    expect(move(40, 50, { detentEvery })).toBe('detent');
    expect(move(95, 88, { detentEvery })).toBe('detent');
    expect(move(-40, -46, { detentEvery })).toBe('detent');
    expect(move(-1, 1, { detentEvery })).toBe('detent');
  });

  it('does not mark leaving a detent', () => {
    expect(move(45, 46, { detentEvery: 45 })).toBe('tick');
    expect(move(45, 44, { detentEvery: 45 })).toBe('tick');
  });

  it('lets a limit win over a detent at the same value', () => {
    expect(move(170, 180, { detentEvery: 45, limited: true })).toBe('limit');
  });
});
