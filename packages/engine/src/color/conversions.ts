import type { RGBA, HSVA, HSLA } from './types';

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

export function rgbaToHsva(rgba: RGBA): HSVA {
  const { r, g, b, a } = rgba;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max, a };
}

export function hsvaToRgba(hsva: HSVA): RGBA {
  const { h, s, v, a } = hsva;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return { r: r + m, g: g + m, b: b + m, a };
}

export function rgbaToHsla(rgba: RGBA): HSLA {
  const { r, g, b, a } = rgba;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l, a };
}

export function hslaToRgba(hsla: HSLA): RGBA {
  const { h, s, l, a } = hsla;
  if (s === 0) return { r: l, g: l, b: l, a };
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return { r: r + m, g: g + m, b: b + m, a };
}

export function rgbaToPixi(rgba: RGBA): number {
  return (round255(rgba.r) << 16) | (round255(rgba.g) << 8) | round255(rgba.b);
}

export function rgbaToCss(rgba: RGBA): string {
  return `rgba(${round255(rgba.r)}, ${round255(rgba.g)}, ${round255(rgba.b)}, ${rgba.a})`;
}
