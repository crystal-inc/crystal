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
});
