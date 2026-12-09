import { interpolate, rgb as toRgbConverter } from 'culori';
import type { RGBA, ColorStop } from './types';

/**
 * culori color-space modes we expose for user-controlled mixing.
 * `srgb` is aliased to culori's `rgb` mode; others pass through.
 */
export type MixSpace = 'srgb' | 'hsl' | 'lch' | 'p3' | 'oklch';

/**
 * Interpolate between two colors at position `t` in the requested color
 * space. `t` is clamped to [0, 1]. Alpha is interpolated linearly as a
 * fallback when the space doesn't carry alpha through.
 */
export function mixColorsInSpace(
  a: RGBA,
  b: RGBA,
  t: number,
  space: MixSpace,
): RGBA {
  const clamped = Math.max(0, Math.min(1, t));
  const mode = space === 'srgb' ? 'rgb' : space;
  const fn = interpolate(
    [
      { mode: 'rgb', r: a.r, g: a.g, b: a.b, alpha: a.a },
      { mode: 'rgb', r: b.r, g: b.g, b: b.b, alpha: b.a },
    ],
    mode,
  );
  const out = fn(clamped);
  const r = toRgbConverter(out);
  return {
    r: r.r ?? 0,
    g: r.g ?? 0,
    b: r.b ?? 0,
    a: r.alpha ?? a.a + (b.a - a.a) * clamped,
  };
}

/**
 * Perceptually-uniform color interpolation via OKLCH.
 * Endpoints are returned exactly to avoid floating-point drift.
 */
export function interpolateColor(a: RGBA, b: RGBA, t: number): RGBA {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const mix = interpolate(
    [
      { mode: 'rgb', r: a.r, g: a.g, b: a.b, alpha: a.a },
      { mode: 'rgb', r: b.r, g: b.g, b: b.b, alpha: b.a },
    ],
    'oklch',
  );
  const out = mix(t);
  const r = toRgbConverter(out);
  return {
    r: r.r ?? 0,
    g: r.g ?? 0,
    b: r.b ?? 0,
    a: r.alpha ?? a.a + (b.a - a.a) * t,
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
  if (clamped >= stops[stops.length - 1]!.position)
    return stops[stops.length - 1]!.color;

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
