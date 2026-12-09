import { describe, expect, it } from 'vitest';
import { MarkTourSeenSchema, TourProgressSchema } from './contract';

describe('tour progress boundary', () => {
  it('holds the newest release seen per known track; a missing track is none seen', () => {
    expect(TourProgressSchema.parse({ seen: {} })).toEqual({ seen: {} });
    expect(TourProgressSchema.parse({ seen: { main: 3 } })).toEqual({
      seen: { main: 3 },
    });
    for (const seen of [{ pro: 1 }, { main: 0 }, { main: 1.5 }])
      expect(TourProgressSchema.safeParse({ seen }).success).toBe(false);
  });

  it('marks one positive release of a known track and rejects owner claims', () => {
    const input = { track: 'main', release: 2 };
    expect(MarkTourSeenSchema.parse(input)).toEqual(input);
    for (const invalid of [
      { ...input, userId: 'other-account' },
      { ...input, track: 'pro' },
      { ...input, release: 0 },
      { track: 'main' },
    ])
      expect(MarkTourSeenSchema.safeParse(invalid).success).toBe(false);
  });
});
