import { describe, it, expect } from 'vitest';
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

  it('falls back to normal for Figma modes with no engine equivalent', () => {
    // "Plus darker" / "Plus lighter" — not in the CSS/engine BlendMode set.
    expect(convertBlendMode('LINEAR_BURN')).toBe('normal');
    expect(convertBlendMode('LINEAR_DODGE')).toBe('normal');
  });

  it('falls back to normal for an unknown mode instead of producing an invalid value', () => {
    expect(convertBlendMode('SOME_FUTURE_MODE')).toBe('normal');
  });
});
