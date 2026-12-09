import { converter } from 'culori';
import type { RGBA, HSVA } from '../types/rgba';

const toHsv = converter('hsv');
const toRgb = converter('rgb');

export function rgbaToHsva(rgba: RGBA): HSVA {
  const hsv = toHsv({
    mode: 'rgb',
    r: rgba.r,
    g: rgba.g,
    b: rgba.b,
    alpha: rgba.a,
  });
  return {
    h: hsv.h ?? 0,
    s: hsv.s ?? 0,
    v: hsv.v ?? 0,
    a: hsv.alpha ?? rgba.a,
  };
}

export function hsvaToRgba(hsva: HSVA): RGBA {
  const rgb = toRgb({
    mode: 'hsv',
    h: hsva.h,
    s: hsva.s,
    v: hsva.v,
    alpha: hsva.a,
  });
  return {
    r: rgb.r ?? 0,
    g: rgb.g ?? 0,
    b: rgb.b ?? 0,
    a: rgb.alpha ?? hsva.a,
  };
}
