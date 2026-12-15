import { parse, rgb, type Rgb } from 'culori';

/**
 * Any CSS colour string as sRGB, or `undefined` when it is not a colour.
 * culori's `parse` throws on some malformed input (e.g. `blr(4px)`) instead
 * of returning `undefined`; every string-to-colour conversion goes through
 * here so none of them can throw on user text.
 */
export function parseColorString(raw: string): Rgb | undefined {
  try {
    return rgb(parse(raw));
  } catch {
    return undefined;
  }
}
