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
