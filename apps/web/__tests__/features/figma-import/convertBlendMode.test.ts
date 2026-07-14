import { describe, it, expect, vi } from 'vitest';
import { convertBlendMode } from '@/features/figma-import/convertBlendMode';

describe('convertBlendMode', () => {
  it('maps NORMAL / PASS_THROUGH / undefined to normal', () => {
    expect(convertBlendMode('NORMAL')).toBe('normal');
    expect(convertBlendMode('PASS_THROUGH')).toBe('normal');
    expect(convertBlendMode(undefined)).toBe('normal');
  });

  it('maps the supported CSS blend modes', () => {
    expect(convertBlendMode('MULTIPLY')).toBe('multiply');
    expect(convertBlendMode('SCREEN')).toBe('screen');
    expect(convertBlendMode('OVERLAY')).toBe('overlay');
    expect(convertBlendMode('COLOR_BURN')).toBe('color-burn');
    expect(convertBlendMode('COLOR_DODGE')).toBe('color-dodge');
    expect(convertBlendMode('SOFT_LIGHT')).toBe('soft-light');
    expect(convertBlendMode('HARD_LIGHT')).toBe('hard-light');
    expect(convertBlendMode('LUMINOSITY')).toBe('luminosity');
  });

  it('maps LINEAR_DODGE to linear-dodge (native Skia Plus) without a warning', () => {
    // Previously fell back to 'normal' silently; now a first-class engine mode.
    const push = vi.fn();
    expect(convertBlendMode('LINEAR_DODGE', push)).toBe('linear-dodge');
    expect(push).not.toHaveBeenCalled();
  });

  it('falls back to normal + warns for Figma modes with no engine equivalent', () => {
    // LINEAR_BURN ("Plus darker") needs a custom SkSL blender — not yet mapped.
    const push = vi.fn();
    expect(convertBlendMode('LINEAR_BURN', push)).toBe('normal');
    expect(push).toHaveBeenCalledWith('Blend mode', expect.stringContaining('LINEAR_BURN'));
  });

  it('falls back to normal for an unknown mode instead of producing an invalid value', () => {
    expect(convertBlendMode('SOME_FUTURE_MODE')).toBe('normal');
  });
});
