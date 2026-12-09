import type { INode } from 'svgson';
import { cssToRgba } from '@repo/paint';
import type { Paint } from '@repo/paint';
import {
  convertLinearGradient,
  convertRadialGradient,
} from './convertGradient';
import { parseUrlRef } from './parseUrlRef';

/**
 * Resolve an SVG paint value to an engine Paint.
 *   - `"none"` / empty                 → undefined
 *   - `"url(#id)"` → linearGradient / radialGradient lookup in defs
 *   - everything else                  → solid, parsed via cssToRgba
 *     (incl. `currentColor` substitution)
 *
 * Opacity (fill-opacity * element opacity for fills,
 * stroke-opacity * element opacity for strokes) is multiplied into the
 * paint's alpha so downstream consumers don't need a separate channel.
 *
 * `elementBox` is the path's geometry bbox — only used when the paint
 * resolves to a gradient with `gradientUnits="objectBoundingBox"`. Pass
 * `{ width: 0, height: 0 }` if the consumer never expects gradients
 * (e.g. text outlines).
 */
export function resolvePaintValue(
  value: string,
  opacity: number,
  currentColor: string,
  defs: Map<string, INode>,
  elementBox: { width: number; height: number },
): Paint | undefined {
  const v = value.trim();
  // CSS keywords are case-insensitive — browsers accept `fill="NONE"` /
  // `fill="CURRENTCOLOR"` and render them correctly. Lowercasing the raw
  // value for the keyword branches matches that behaviour without
  // affecting `url(...)` parsing (handled separately) or actual colour
  // strings (cssToRgba normalises those internally).
  const vLower = v.toLowerCase();
  if (vLower === 'none' || v === '') return undefined;

  const id = parseUrlRef(v);
  if (id !== null) {
    const def = defs.get(id);
    if (!def) return undefined;
    if (def.name === 'linearGradient')
      return convertLinearGradient(def, elementBox, opacity);
    if (def.name === 'radialGradient')
      return convertRadialGradient(def, elementBox, opacity);
    return undefined;
  }

  const colorString = vLower === 'currentcolor' ? currentColor : v;
  const rgba = cssToRgba(colorString);
  if (!rgba) return undefined;
  return { type: 'solid', color: { ...rgba, a: rgba.a * opacity } };
}
