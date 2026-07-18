import { describe, it, expect } from 'vitest';
import type { RGBA } from '@repo/paint';
import {
  applyColorModifierDirect,
  resolveVariableValue as resolveVariableValueResult,
} from '../../../src/variables/resolution';
import type { Variable, AnyVariableValue } from '../../../src/variables/types';
import { resolvedValue } from './_resultTestUtils';

const resolveVariableValue = (...args: Parameters<typeof resolveVariableValueResult>) =>
  resolvedValue(resolveVariableValueResult(...args));

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };
const BLUE: RGBA = { r: 0, g: 0, b: 1, a: 1 };
const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

describe('applyColorModifierDirect', () => {
  it('alpha sets the a channel and ignores space', () => {
    const out = applyColorModifierDirect(RED, 'alpha', 'srgb', 0.3);
    expect(out.r).toBeCloseTo(1, 5);
    expect(out.g).toBeCloseTo(0, 5);
    expect(out.b).toBeCloseTo(0, 5);
    expect(out.a).toBeCloseTo(0.3, 5);
  });

  it('alpha clamps to [0, 1]', () => {
    expect(applyColorModifierDirect(RED, 'alpha', 'srgb', -1).a).toBe(0);
    expect(applyColorModifierDirect(RED, 'alpha', 'srgb', 2).a).toBe(1);
  });

  it('lighten raises OKLCH lightness', () => {
    const out = applyColorModifierDirect(RED, 'lighten', 'srgb', 0.2);
    // Lightened red should be perceptually brighter — simple sanity check:
    // its linear luma (r*.2126 + g*.7152 + b*.0722) should exceed plain red's.
    const lumaIn = RED.r * 0.2126 + RED.g * 0.7152 + RED.b * 0.0722;
    const lumaOut = out.r * 0.2126 + out.g * 0.7152 + out.b * 0.0722;
    expect(lumaOut).toBeGreaterThan(lumaIn);
  });

  it('darken lowers OKLCH lightness', () => {
    const out = applyColorModifierDirect(RED, 'darken', 'srgb', 0.2);
    const lumaIn = RED.r * 0.2126 + RED.g * 0.7152 + RED.b * 0.0722;
    const lumaOut = out.r * 0.2126 + out.g * 0.7152 + out.b * 0.0722;
    expect(lumaOut).toBeLessThan(lumaIn);
  });

  it('mix with t=0 returns base, t=1 returns mixWith', () => {
    const atZero = applyColorModifierDirect(RED, 'mix', 'srgb', 0, BLUE);
    expect(atZero.r).toBeCloseTo(1, 3);
    expect(atZero.b).toBeCloseTo(0, 3);

    const atOne = applyColorModifierDirect(RED, 'mix', 'srgb', 1, BLUE);
    expect(atOne.r).toBeCloseTo(0, 3);
    expect(atOne.b).toBeCloseTo(1, 3);
  });

  it('mix at t=0.5 in sRGB sits between endpoints', () => {
    const out = applyColorModifierDirect(RED, 'mix', 'srgb', 0.5, BLUE);
    expect(out.r).toBeGreaterThan(0);
    expect(out.r).toBeLessThan(1);
    expect(out.b).toBeGreaterThan(0);
    expect(out.b).toBeLessThan(1);
  });

  it('mix without mixWith returns base unchanged', () => {
    const out = applyColorModifierDirect(RED, 'mix', 'srgb', 0.5);
    expect(out).toEqual(RED);
  });

  it('mix in different spaces produces different colors', () => {
    const srgb = applyColorModifierDirect(RED, 'mix', 'srgb', 0.5, BLUE);
    const lch = applyColorModifierDirect(RED, 'mix', 'lch', 0.5, BLUE);
    // sRGB midpoint gives ~(0.5, 0, 0.5); LCH midpoint traces a different arc.
    const distance = Math.hypot(srgb.r - lch.r, srgb.g - lch.g, srgb.b - lch.b);
    expect(distance).toBeGreaterThan(0.01);
  });
});
describe('resolveVariableValue — color with modifier', () => {
  it('resolves a color token with alpha modifier (literal source)', () => {
    const token: AnyVariableValue = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
    };
    const resolved = resolveVariableValue(token, 'color', new Map());
    expect(resolved).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
  });

  it('resolves a color token whose source is a reference', () => {
    const ctx = new Map<string, Variable>();
    ctx.set('brand.primary', {
      name: 'primary',
      type: 'color',
      value: { type: 'color', source: '#ff0000' },
    });

    const token: AnyVariableValue = {
      type: 'color',
      source: '{brand.primary}',
      modifier: { type: 'alpha', value: '0.4', space: 'srgb' },
    };

    const resolved = resolveVariableValue(token, 'color', ctx);
    expect(resolved).toEqual({ r: 1, g: 0, b: 0, a: 0.4 });
  });

  it('resolves a token whose modifier value is a variable reference', () => {
    const ctx = new Map<string, Variable>();
    ctx.set('alpha.hover', {
      name: 'hover',
      type: 'number',
      value: { type: 'number', source: '0.7' },
    });

    const token: AnyVariableValue = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'alpha', value: '{alpha.hover}', space: 'srgb' },
    };

    const resolved = resolveVariableValue(token, 'color', ctx);
    expect(resolved).toEqual({ r: 1, g: 0, b: 0, a: 0.7 });
  });

  it('resolves a mix modifier with reference color', () => {
    const ctx = new Map<string, Variable>();
    ctx.set('palette.white', {
      name: 'white',
      type: 'color',
      value: { type: 'color', source: '#ffffff' },
    });

    const token: AnyVariableValue = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'mix', value: '0.5', space: 'srgb', color: '{palette.white}' },
    };

    const resolved = resolveVariableValue(token, 'color', ctx) as RGBA;
    // Mixing red with white at 0.5 — red stays at 1, green/blue rise.
    expect(resolved.r).toBeCloseTo(1, 3);
    expect(resolved.g).toBeGreaterThan(0);
    expect(resolved.b).toBeGreaterThan(0);
  });

  it('returns undefined when source fails to resolve', () => {
    const token: AnyVariableValue = {
      type: 'color',
      source: '{missing}',
      modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
    };
    expect(resolveVariableValue(token, 'color', new Map())).toBeUndefined();
  });

  it('returns undefined when modifier amount fails to resolve', () => {
    const token: AnyVariableValue = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'alpha', value: '{missing}', space: 'srgb' },
    };
    expect(resolveVariableValue(token, 'color', new Map())).toBeUndefined();
  });

  it('returns undefined when mix color fails to resolve', () => {
    const token: AnyVariableValue = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'mix', value: '0.5', space: 'srgb', color: '{missing}' },
    };
    expect(resolveVariableValue(token, 'color', new Map())).toBeUndefined();
  });
});

// Coverage matrix for the modifier-amount unit conversion bug — alpha "50%"
// must mean 0.5, not 50 (which then clamps to max alpha). Same fix-once-and-everywhere
// rule that already covers primitive resolve, composite parts, and expression refs.
describe('modifier amount applies unit conversion (rem/em/% → number)', () => {
  it.each([
    ['0.5',  0.5],
    ['50%',  0.5],
    ['100%', 1],
    ['0%',   0],
  ])('alpha source "%s" → final alpha %j', (source, expectedAlpha) => {
    const token: AnyVariableValue = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'alpha', value: source, space: 'srgb' },
    };
    const result = resolveVariableValue(token, 'color', new Map()) as RGBA | undefined;
    expect(result?.a).toBeCloseTo(expectedAlpha, 5);
  });

  it('lighten "50%" shifts by 0.5 in OKLCH (not 50, which would saturate to white)', () => {
    const token: AnyVariableValue = {
      type: 'color',
      source: '#000000',
      modifier: { type: 'lighten', value: '50%', space: 'srgb' },
    };
    const result = resolveVariableValue(token, 'color', new Map()) as RGBA | undefined;
    // With the bug (amount=50 instead of 0.5), the OKLCH lightness saturates
    // and produces pure white. With the fix, lightness = 0 + 0.5 = mid-gray.
    expect(result).toBeDefined();
    expect(result!.r).toBeLessThan(1);
    expect(result!.g).toBeLessThan(1);
    expect(result!.b).toBeLessThan(1);
  });
});
