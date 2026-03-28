import type { RGBA } from '../types/rgba';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function round255(v: number): number {
  return Math.round(clamp01(v) * 255);
}

export function rgbaToPixi(rgba: RGBA): number {
  return (round255(rgba.r) << 16) | (round255(rgba.g) << 8) | round255(rgba.b);
}

export function rgbaToCss(rgba: RGBA): string {
  return `rgba(${round255(rgba.r)}, ${round255(rgba.g)}, ${round255(rgba.b)}, ${rgba.a})`;
}
