import type { INode } from 'svgson';
import { cssToRgba } from '@repo/paint';
import type { Fill, Paint } from '@repo/paint';
import { convertLinearGradient, convertRadialGradient } from './convertGradient';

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
    if (def.name === 'linearGradient') return convertLinearGradient(def, elementBox, opacity);
    if (def.name === 'radialGradient') return convertRadialGradient(def, elementBox, opacity);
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
