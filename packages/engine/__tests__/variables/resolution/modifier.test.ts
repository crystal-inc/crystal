import { describe, it, expect } from 'vitest';
import type { RGBA } from '@repo/paint';
import { applyColorOperation, resolveToken } from '../../../src/variables/resolution';
import type { Variable, AnyToken, ColorModifier, ColorSpace } from '../../../src/variables/types';

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };
const BLUE: RGBA = { r: 0, g: 0, b: 1, a: 1 };
const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

describe('applyColorOperation', () => {
  it('alpha sets the a channel and ignores space', () => {
    const out = applyColorOperation(RED, { type: 'alpha', space: 'srgb' }, 0.3);
    expect(out.r).toBeCloseTo(1, 5);
    expect(out.g).toBeCloseTo(0, 5);
    expect(out.b).toBeCloseTo(0, 5);
    expect(out.a).toBeCloseTo(0.3, 5);
  });

  it('alpha clamps to [0, 1]', () => {
    expect(applyColorOperation(RED, { type: 'alpha', space: 'srgb' }, -1).a).toBe(0);
    expect(applyColorOperation(RED, { type: 'alpha', space: 'srgb' }, 2).a).toBe(1);
  });

  it('lighten raises OKLCH lightness', () => {
    const out = applyColorOperation(RED, { type: 'lighten', space: 'srgb' }, 0.2);
    // Lightened red should be perceptually brighter — simple sanity check:
    // its linear luma (r*.2126 + g*.7152 + b*.0722) should exceed plain red's.
    const lumaIn = RED.r * 0.2126 + RED.g * 0.7152 + RED.b * 0.0722;
    const lumaOut = out.r * 0.2126 + out.g * 0.7152 + out.b * 0.0722;
    expect(lumaOut).toBeGreaterThan(lumaIn);
  });

  it('darken lowers OKLCH lightness', () => {
    const out = applyColorOperation(RED, { type: 'darken', space: 'srgb' }, 0.2);
    const lumaIn = RED.r * 0.2126 + RED.g * 0.7152 + RED.b * 0.0722;
    const lumaOut = out.r * 0.2126 + out.g * 0.7152 + out.b * 0.0722;
    expect(lumaOut).toBeLessThan(lumaIn);
  });

  it('mix with t=0 returns base, t=1 returns mixWith', () => {
    const op = { type: 'mix' as const, space: 'srgb' as const };
    const atZero = applyColorOperation(RED, op, 0, BLUE);
    expect(atZero.r).toBeCloseTo(1, 3);
    expect(atZero.b).toBeCloseTo(0, 3);

    const atOne = applyColorOperation(RED, op, 1, BLUE);
    expect(atOne.r).toBeCloseTo(0, 3);
    expect(atOne.b).toBeCloseTo(1, 3);
  });

  it('mix at t=0.5 in sRGB sits between endpoints', () => {
    const op = { type: 'mix' as const, space: 'srgb' as const };
    const out = applyColorOperation(RED, op, 0.5, BLUE);
    expect(out.r).toBeGreaterThan(0);
    expect(out.r).toBeLessThan(1);
    expect(out.b).toBeGreaterThan(0);
    expect(out.b).toBeLessThan(1);
  });

  it('mix without mixWith returns base unchanged', () => {
    const op = { type: 'mix' as const, space: 'srgb' as const };
    const out = applyColorOperation(RED, op, 0.5);
    expect(out).toEqual(RED);
  });

  it('mix in different spaces produces different colors', () => {
    const mkOp = (space: 'srgb' | 'lch') => ({ type: 'mix' as const, space });
    const srgb = applyColorOperation(RED, mkOp('srgb'), 0.5, BLUE);
    const lch = applyColorOperation(RED, mkOp('lch'), 0.5, BLUE);
    // sRGB midpoint gives ~(0.5, 0, 0.5); LCH midpoint traces a different arc.
    const distance = Math.hypot(srgb.r - lch.r, srgb.g - lch.g, srgb.b - lch.b);
    expect(distance).toBeGreaterThan(0.01);
  });
});

describe('resolveToken — color with modifier', () => {
  it('resolves a color token with alpha modifier (literal source)', () => {
    const token: AnyToken = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
    };
    const resolved = resolveToken(token, 'color', new Map());
    expect(resolved).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
  });

  it('resolves a color token whose source is a reference', () => {
    const ctx = new Map<string, Variable>();
    ctx.set('brand.primary', {
      name: 'primary',
      type: 'color',
      value: { type: 'color', source: '#ff0000' },
    });

    const token: AnyToken = {
      type: 'color',
      source: '{brand.primary}',
      modifier: { type: 'alpha', value: '0.4', space: 'srgb' },
    };

    const resolved = resolveToken(token, 'color', ctx);
    expect(resolved).toEqual({ r: 1, g: 0, b: 0, a: 0.4 });
  });

  it('resolves a token whose modifier value is a variable reference', () => {
    const ctx = new Map<string, Variable>();
    ctx.set('alpha.hover', {
      name: 'hover',
      type: 'number',
      value: { type: 'number', source: '0.7' },
    });

    const token: AnyToken = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'alpha', value: '{alpha.hover}', space: 'srgb' },
    };

    const resolved = resolveToken(token, 'color', ctx);
    expect(resolved).toEqual({ r: 1, g: 0, b: 0, a: 0.7 });
  });

  it('resolves a mix modifier with reference color', () => {
    const ctx = new Map<string, Variable>();
    ctx.set('palette.white', {
      name: 'white',
      type: 'color',
      value: { type: 'color', source: '#ffffff' },
    });

    const token: AnyToken = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'mix', value: '0.5', space: 'srgb', color: '{palette.white}' },
    };

    const resolved = resolveToken(token, 'color', ctx) as RGBA;
    // Mixing red with white at 0.5 — red stays at 1, green/blue rise.
    expect(resolved.r).toBeCloseTo(1, 3);
    expect(resolved.g).toBeGreaterThan(0);
    expect(resolved.b).toBeGreaterThan(0);
  });

  it('returns undefined when source fails to resolve', () => {
    const token: AnyToken = {
      type: 'color',
      source: '{missing}',
      modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
    };
    expect(resolveToken(token, 'color', new Map())).toBeUndefined();
  });

  it('returns undefined when modifier amount fails to resolve', () => {
    const token: AnyToken = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'alpha', value: '{missing}', space: 'srgb' },
    };
    expect(resolveToken(token, 'color', new Map())).toBeUndefined();
  });

  it('returns undefined when mix color fails to resolve', () => {
    const token: AnyToken = {
      type: 'color',
      source: '#ff0000',
      modifier: { type: 'mix', value: '0.5', space: 'srgb', color: '{missing}' },
    };
    expect(resolveToken(token, 'color', new Map())).toBeUndefined();
  });
});
