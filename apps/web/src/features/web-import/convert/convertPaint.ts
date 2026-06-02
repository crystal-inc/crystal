import type { WebImportLayerNode } from '@repo/api-contracts';
import { solidFill, type Fill, type Stroke } from '@repo/paint';

type WebFill = WebImportLayerNode['fills'][number];
type WebStroke = NonNullable<WebImportLayerNode['strokes']>[number];

/**
 * Convert captured fills to engine `Fill[]`. Only solid fills are supported
 * here — an `image`-type fill (CSS background-image) is handled separately via
 * the engine image component, so it is dropped from the fill list. The captured
 * color is already normalized RGBA, so it maps straight into `solidFill`.
 */
export function convertFills(fills: readonly WebFill[]): Fill[] {
  const result: Fill[] = [];
  for (const f of fills) {
    if (f.type !== 'solid') continue;
    result.push(solidFill(f.color));
  }
  return result;
}

/**
 * Convert captured borders to engine `Stroke[]`. A CSS border paints inside the
 * element's bounding box (which `rect` already measures), so it maps to an
 * `inside` stroke. The captured color is normalized RGBA.
 */
export function convertStrokes(strokes: readonly WebStroke[] | undefined): Stroke[] {
  if (!strokes) return [];
  return strokes.map((s) => ({
    paint: { type: 'solid', color: s.color },
    width: s.weight,
    opacity: 1,
    position: 'inside',
    visible: true,
    blendMode: 'normal',
  }));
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
