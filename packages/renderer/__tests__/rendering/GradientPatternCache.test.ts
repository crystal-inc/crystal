import { describe, it, expect } from 'vitest';
import { GradientPatternCache } from '../../src/rendering/GradientPatternCache';
import type { AngularGradientPaint } from '@repo/paint';

describe('GradientPatternCache', () => {
  it('creates a cache instance', () => {
    const cache = new GradientPatternCache();
    expect(cache).toBeDefined();
  });

  it('generates consistent cache keys', () => {
    const cache = new GradientPatternCache();
    const paint: AngularGradientPaint = {
      type: 'angular-gradient',
      stops: [
        { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
      center: { x: 0.5, y: 0.5 },
      angle: 0,
    };
    const key1 = cache.getCacheKey(paint, 100, 100);
    const key2 = cache.getCacheKey(paint, 100, 100);
    expect(key1).toBe(key2);
  });

  it('generates different keys for different dimensions', () => {
    const cache = new GradientPatternCache();
    const paint: AngularGradientPaint = {
      type: 'angular-gradient',
      stops: [
        { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
      center: { x: 0.5, y: 0.5 },
      angle: 0,
    };
    const key1 = cache.getCacheKey(paint, 100, 100);
    const key2 = cache.getCacheKey(paint, 200, 100);
    expect(key1).not.toBe(key2);
  });

  it('clears cache', () => {
    const cache = new GradientPatternCache();
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
