import { describe, it, expect } from 'vitest';
import { solid, linearGradient, radialGradient, isValidHex, InvalidPaintError } from '../src/paint';

describe('paint helpers', () => {
  it('solid builds a normalized solid paint', () => {
    expect(solid('#f00')).toEqual({ type: 'solid', color: '#f00' });
    expect(solid('#ff0000', 0.5)).toEqual({ type: 'solid', color: '#ff0000', opacity: 0.5 });
  });
  it('rejects an invalid hex', () => {
    expect(isValidHex('#zzz')).toBe(false);
    expect(() => solid('nope')).toThrow(InvalidPaintError);
  });
  it('linearGradient carries angle + DTCG stops', () => {
    const g = linearGradient({ angle: 45, stops: [{ color: '#f0f', position: 0 }, { color: '#0ff', position: 1 }] });
    expect(g.type).toBe('linear-gradient');
    expect(g.angle).toBe(45);
    expect(g.stops).toHaveLength(2);
  });
  it('clamps stop positions into [0,1]', () => {
    const g = linearGradient({ angle: 0, stops: [{ color: '#000', position: -5 }, { color: '#fff', position: 42 }] });
    expect(g.stops[0]!.position).toBe(0);
    expect(g.stops[1]!.position).toBe(1);
  });
  it('rejects an empty-stops gradient', () => {
    expect(() => linearGradient({ angle: 0, stops: [] })).toThrow(InvalidPaintError);
  });

  it('carries an optional 2×3 gradient transform as an independent array (no leak)', () => {
    const t: [number, number, number, number, number, number] = [0.8, 0.2, 0.05, -0.15, 0.9, 0.1];
    const g = linearGradient({ angle: 0, stops: [{ color: '#f00', position: 0 }], transform: t });
    expect(g.transform).toEqual(t);
    expect(g.transform).not.toBe(t); // copied by value
    g.transform![2] = 99;
    expect(t[2]).toBe(0.05); // mutation does not leak back

    const r = radialGradient({ stops: [{ color: '#0f0', position: 0 }], transform: t });
    expect(r.transform).toEqual(t);
    expect(r.transform).not.toBe(t);
  });

  it('an absent transform stays absent (axis-aligned = identity)', () => {
    const g = linearGradient({ angle: 30, stops: [{ color: '#000', position: 0 }] });
    expect(g.transform).toBeUndefined();
  });

  it('canonicalizes a bare radial gradient to explicit engine-compatible geometry', () => {
    const gradient = radialGradient({ stops: [{ color: '#000', position: 0 }] });
    expect(gradient.center).toEqual({ x: 0.5, y: 0.5 });
    expect(gradient.radius).toEqual({ x: 0.5, y: 0.5 });
  });
});
