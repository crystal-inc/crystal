import type { INode } from 'svgson';
import { cssToRgba } from '@repo/paint';
import type { Fill, Stroke, Paint } from '@repo/paint';
import { parseLinearGradient, parseRadialGradient } from './convertGradient';

/**
 * Convert an SVG `fill` or `stroke` value to a Fill or Stroke payload.
 *
 * - `"none"` → undefined (no fill/stroke at all)
 * - `"currentColor"` → resolved via `currentColor` argument
 * - `"#hex"`, `"rgb(...)"`, `"hsl(...)"`, named colors → solid paint via cssToRgba
 * - `"url(#id)"` → undefined here (caller resolves via gradient lookup)
 */
/**
 * Resolve an SVG paint value to an engine Paint.
 * - "none" / "" → undefined
 * - "url(#id)" → look up in defs; linearGradient/radialGradient supported
 * - solid: parsed via cssToRgba (handles currentColor too)
 *
 * Opacity (fill-opacity * element opacity) is multiplied into the alpha.
 */
export function resolvePaintValue(
  value: string,
  opacity: number,
  currentColor: string,
  defs: Map<string, INode>,
  elementBox: { width: number; height: number },
): Paint | undefined {
  const v = value.trim();
  if (v === 'none' || v === '') return undefined;

  if (v.startsWith('url(')) {
    const id = v.replace(/^url\(#?/, '').replace(/\)$/, '');
    const def = defs.get(id);
    if (!def) return undefined;
    if (def.name === 'linearGradient') return parseLinearGradient(def, elementBox, opacity);
    if (def.name === 'radialGradient') return parseRadialGradient(def, elementBox, opacity);
    return undefined;
  }

  const colorString = v === 'currentColor' ? currentColor : v;
  const rgba = cssToRgba(colorString);
  if (!rgba) return undefined;
  return { type: 'solid', color: { ...rgba, a: rgba.a * opacity } };
}

export function convertSolidPaint(value: string, opacity: number, currentColor: string): Fill | undefined {
  const v = value.trim();
  if (v === 'none' || v === '') return undefined;
  if (v.startsWith('url(')) return undefined;

  const colorString = v === 'currentColor' ? currentColor : v;
  const rgba = cssToRgba(colorString);
  if (!rgba) return undefined;

  return {
    paint: { type: 'solid', color: { ...rgba, a: rgba.a * opacity } },
    opacity: 1,
    visible: true,
    blendMode: 'normal',
  };
}

export function convertSolidStroke(
  value: string,
  width: number,
  opacity: number,
  currentColor: string,
): Stroke | undefined {
  const fill = convertSolidPaint(value, opacity, currentColor);
  if (!fill) return undefined;
  return {
    paint: fill.paint,
    width,
    opacity: 1,
    position: 'center',
    visible: true,
    blendMode: 'normal',
  };
}
