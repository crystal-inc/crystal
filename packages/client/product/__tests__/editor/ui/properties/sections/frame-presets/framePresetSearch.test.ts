import { describe, expect, it } from 'vitest';
import type { FramePreset } from '@repo/engine/nodes';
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
});
