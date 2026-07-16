import { describe, expect, it } from 'vitest';
import { equalFill } from '../src/equality';
import type { Effect, Fill } from '../src';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const base: Fill = { paint: { type: 'solid', color: RED }, opacity: 1, visible: true };

describe('linear-dodge blend mode', () => {
  it('is a first-class BlendMode usable on a fill', () => {
    const additive: Fill = { ...base, blendMode: 'linear-dodge' };
    // equalFill compares blendMode generically, so a linear-dodge fill is
    // equal to itself and distinct from a normal / unset-blend fill.
    expect(equalFill(additive, additive)).toBe(true);
    expect(equalFill(additive, { ...base, blendMode: 'normal' })).toBe(false);
    expect(equalFill(additive, base)).toBe(false);
  });
});

describe('linear-burn blend mode', () => {
  it('is a first-class BlendMode usable on a fill', () => {
    const subtractive: Fill = { ...base, blendMode: 'linear-burn' };
    // equalFill compares blendMode generically, so a linear-burn fill is
    // equal to itself and distinct from a normal / linear-dodge / unset fill.
    expect(equalFill(subtractive, subtractive)).toBe(true);
    expect(equalFill(subtractive, { ...base, blendMode: 'normal' })).toBe(false);
    expect(equalFill(subtractive, { ...base, blendMode: 'linear-dodge' })).toBe(false);
    expect(equalFill(subtractive, base)).toBe(false);
  });
});

describe('Effect.blendMode', () => {
  it('carries an optional blend mode and round-trips structurally', () => {
    const effect: Effect = {
      type: 'dropShadow',
      visible: true,
      radius: 8,
      color: { r: 0, g: 0, b: 0, a: 0.5 },
      offset: { x: 4, y: 4 },
      blendMode: 'linear-dodge',
    };
    const clone: Effect = structuredClone(effect);
    expect(clone).toEqual(effect);
    expect(clone.blendMode).toBe('linear-dodge');
  });

  it('is optional — omitted means inherit the default (normal)', () => {
    const effect: Effect = { type: 'innerShadow', visible: true, radius: 2 };
    expect(effect.blendMode).toBeUndefined();
  });
});
