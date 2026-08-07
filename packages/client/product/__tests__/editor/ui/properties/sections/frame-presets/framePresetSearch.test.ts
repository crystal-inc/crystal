import { describe, expect, it } from 'vitest';
import { FRAME_PRESETS, type FramePreset } from '@repo/engine/nodes';
import { matchesFramePreset } from '@/features/editor/ui/properties/sections/frame-presets/framePresetSearch';

const IPHONE: FramePreset = {
  id: 'iphone-16-pro',
  name: 'iPhone 16 Pro',
  width: 402,
  height: 874,
};

describe('matchesFramePreset', () => {
  it('matches a name substring', () => {
    expect(matchesFramePreset(IPHONE, 'phone')).toBe(true);
    expect(matchesFramePreset(IPHONE, '16 pro')).toBe(true);
  });

  it('matches either dimension', () => {
    expect(matchesFramePreset(IPHONE, '402')).toBe(true);
    expect(matchesFramePreset(IPHONE, '874')).toBe(true);
  });

  it('matches a full dimension pair written either way', () => {
    expect(matchesFramePreset(IPHONE, '402 × 874')).toBe(true);
    expect(matchesFramePreset(IPHONE, '402x874')).toBe(true);
  });

  it('rejects a query that appears nowhere', () => {
    expect(matchesFramePreset(IPHONE, 'ipad')).toBe(false);
    expect(matchesFramePreset(IPHONE, '999')).toBe(false);
  });

  it('only tests the dimension spellings for a query carrying a digit', () => {
    const hits = FRAME_PRESETS.filter((preset) =>
      matchesFramePreset(preset, 'x'),
    );

    // The motivating case: `x` is a substring of the `WxH` spelling of every
    // preset, so an unguarded predicate answers this query with all 55 sizes —
    // strictly worse than not filtering. Typing `x` must find "X post".
    expect(hits.map((preset) => preset.name)).toContain('X post');
    expect(hits.map((preset) => preset.name)).toContain('X header');

    // A digit-free query is matched on the NAME ONLY, so the hits are exactly
    // the presets with an `x` in the name — which includes every "… Pro Max",
    // not just the two X sizes. That is a small slice of the catalog, and the
    // bound is what fails if the dimension spellings are tested anyway.
    expect(hits).toEqual(
      FRAME_PRESETS.filter((preset) => preset.name.toLowerCase().includes('x')),
    );
    expect(hits.length).toBeLessThan(FRAME_PRESETS.length / 2);
    expect(matchesFramePreset(IPHONE, 'x')).toBe(false);

    // `×` appears in no name, so it must match nothing at all.
    expect(
      FRAME_PRESETS.filter((preset) => matchesFramePreset(preset, '×')),
    ).toEqual([]);

    // The digit-bearing spellings keep working.
    expect(matchesFramePreset(IPHONE, '402x874')).toBe(true);
    expect(matchesFramePreset(IPHONE, '402 × 874')).toBe(true);
  });
});
