import type { WebImportLayerNode } from '@repo/api-contracts';
import type { Fill, RGBA } from '@repo/paint';

type WebFill = WebImportLayerNode['fills'][number];

function convertColor(color: { r: number; g: number; b: number; a: number }): RGBA {
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

/**
 * Convert captured fills to engine `Fill[]`. Only solid fills are supported
 * here — an `image`-type fill (CSS background-image) is handled separately via
 * the engine image component, so it is dropped from the fill list.
 */
export function convertFills(fills: readonly WebFill[]): Fill[] {
  const result: Fill[] = [];
  for (const f of fills) {
    if (f.type !== 'solid') continue;
    result.push({
      paint: { type: 'solid', color: convertColor(f.color) },
      opacity: 1,
      visible: true,
    });
  }
  return result;
}

type WebImageFill = Extract<WebFill, { type: 'image' }>;

/**
 * Return the first `image`-type fill (a CSS background-image) on a node, or
 * `undefined`. An image fill is NOT an engine fill — the engine `@repo/paint`
 * Paint model has no image type — so it is handled via node-type promotion in
 * the converter (a node with an image fill becomes an engine `image` node).
 * Mirrors the helper of the same name in the existing import converters.
 */
export function hasImageFill(fills: readonly WebFill[]): WebImageFill | undefined {
  return fills.find((f): f is WebImageFill => f.type === 'image');
}
