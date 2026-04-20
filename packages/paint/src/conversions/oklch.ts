import { converter } from 'culori';
import type { RGBA } from '../types/rgba';

export interface OKLCHA {
  l: number; // lightness 0..1
  c: number; // chroma 0..~0.4
  h: number; // hue 0..360 (degrees)
  a: number; // alpha 0..1
}

const toOklch = converter('oklch');
const toRgb = converter('rgb');

export function rgbaToOklch(rgba: RGBA): OKLCHA {
  const o = toOklch({ mode: 'rgb', r: rgba.r, g: rgba.g, b: rgba.b, alpha: rgba.a });
  return { l: o.l ?? 0, c: o.c ?? 0, h: o.h ?? 0, a: o.alpha ?? rgba.a };
}

export function oklchToRgba(oklch: OKLCHA): RGBA {
  const r = toRgb({ mode: 'oklch', l: oklch.l, c: oklch.c, h: oklch.h, alpha: oklch.a });
  return { r: r.r ?? 0, g: r.g ?? 0, b: r.b ?? 0, a: r.alpha ?? oklch.a };
}
