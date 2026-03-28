import type { RGBA } from '../types/rgba';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function round255(v: number): number {
  return Math.round(clamp01(v) * 255);
}

function toHex2(n: number): string {
  return n.toString(16).padStart(2, '0');
}

export function rgbaToHex(rgba: RGBA): string {
  return `#${toHex2(round255(rgba.r))}${toHex2(round255(rgba.g))}${toHex2(round255(rgba.b))}`;
}

export function rgbaToHex8(rgba: RGBA): string {
  return `${rgbaToHex(rgba)}${toHex2(round255(rgba.a))}`;
}

export function hexToRgba(hex: string, a?: number): RGBA {
  let h = hex.startsWith('#') ? hex.slice(1) : hex;
  if (h.length === 3) { h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2); }
  const hasAlpha = h.length === 8;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const parsedA = hasAlpha ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return { r, g, b, a: a ?? parsedA };
}
