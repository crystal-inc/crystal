import { describe, it, expect } from 'vitest';
import { FRAME_PRESETS, FRAME_PRESET_GROUPS } from '../../src/nodes/presets';

describe('frame preset catalog', () => {
  it('gives every preset a unique id', () => {
    const ids = FRAME_PRESETS.map((preset) => preset.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('flattens every group into FRAME_PRESETS', () => {
    const total = FRAME_PRESET_GROUPS.reduce(
      (sum, group) => sum + group.presets.length,
      0,
    );

    expect(FRAME_PRESETS).toHaveLength(total);
    expect(total).toBe(55);
  });

  it('covers the seven built-in groups in display order', () => {
    expect(FRAME_PRESET_GROUPS.map((group) => group.id)).toEqual([
      'phone',
      'tablet',
      'desktop',
      'presentation',
      'watch',
      'paper',
      'social',
    ]);
  });

  it('labels every group and never ships an empty one', () => {
    for (const group of FRAME_PRESET_GROUPS) {
      expect(group.label.length).toBeGreaterThan(0);
      expect(group.presets.length).toBeGreaterThan(0);
    }
  });

  it('gives every preset finite positive dimensions', () => {
    for (const preset of FRAME_PRESETS) {
      expect(Number.isFinite(preset.width)).toBe(true);
      expect(Number.isFinite(preset.height)).toBe(true);
      expect(preset.width).toBeGreaterThan(0);
      expect(preset.height).toBeGreaterThan(0);
    }
  });

  it('names every preset', () => {
    for (const preset of FRAME_PRESETS) {
      expect(preset.name.trim().length).toBeGreaterThan(0);
    }
  });
});
