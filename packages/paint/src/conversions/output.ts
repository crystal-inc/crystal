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

/** Parses a CSS color string (#hex or rgb/rgba) to a PixiJS 0xRRGGBB integer. */
export function cssToPixi(raw: string): number {
  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3) {
      return parseInt(hex[0]! + hex[0]! + hex[1]! + hex[1]! + hex[2]! + hex[2]!, 16);
    }
    return parseInt(hex, 16);
  }
  const match = raw.match(/rgba?\(\s*(\d+),?\s+(\d+),?\s+(\d+)/);
  if (match) {
    return (Number(match[1]) << 16) | (Number(match[2]) << 8) | Number(match[3]);
  }
  return 0x000000;
}
