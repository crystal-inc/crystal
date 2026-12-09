import { converter } from 'culori';
import type { RGBA, HSLA } from '../types/rgba';

const toHsl = converter('hsl');
const toRgb = converter('rgb');

export function rgbaToHsla(rgba: RGBA): HSLA {
  const hsl = toHsl({
    mode: 'rgb',
    r: rgba.r,
    g: rgba.g,
    b: rgba.b,
    alpha: rgba.a,
  });
  return {
    h: hsl.h ?? 0,
    s: hsl.s ?? 0,
    l: hsl.l ?? 0,
    a: hsl.alpha ?? rgba.a,
  };
}

export function hslaToRgba(hsla: HSLA): RGBA {
  const rgb = toRgb({
    mode: 'hsl',
    h: hsla.h,
    s: hsla.s,
    l: hsla.l,
    alpha: hsla.a,
  });
  return {
    r: rgb.r ?? 0,
    g: rgb.g ?? 0,
    b: rgb.b ?? 0,
    a: rgb.alpha ?? hsla.a,
  };
}
