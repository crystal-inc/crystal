import type { RGBA, ColorStop } from './types';

export function interpolateColor(a: RGBA, b: RGBA, t: number): RGBA {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: a.a + (b.a - a.a) * t,
  };
}

/**
 * Sample a gradient at position t (0-1).
 * Stops must be sorted by ascending position.
 */
export function sampleGradient(stops: ColorStop[], t: number): RGBA {
  if (stops.length === 0) return { r: 0, g: 0, b: 0, a: 1 };
  if (stops.length === 1) return stops[0]!.color;

  const clamped = Math.max(0, Math.min(1, t));

  if (clamped <= stops[0]!.position) return stops[0]!.color;
  if (clamped >= stops[stops.length - 1]!.position) return stops[stops.length - 1]!.color;

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (clamped >= a.position && clamped <= b.position) {
      const range = b.position - a.position;
      const local = range === 0 ? 0 : (clamped - a.position) / range;
      return interpolateColor(a.color, b.color, local);
    }
  }

  return stops[stops.length - 1]!.color;
}
