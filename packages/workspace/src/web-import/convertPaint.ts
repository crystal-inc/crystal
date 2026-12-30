import { generateId, uniformValue } from '@repo/shared';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { solidFill, type Fill, type Stroke } from '@repo/paint';

type WebFill = WebImportLayerNode['fills'][number];
type WebStroke = NonNullable<WebImportLayerNode['strokes']>[number];

/**
 * Convert captured fills to engine `Fill[]`. Only solid fills are supported
 * here together with editable gradients and content-addressed image paints.
 * The resolver stages image bytes at the import boundary; unresolved fills are omitted.
 */
export function convertFills(
  fills: readonly WebFill[],
  resolveImageHash?: (assetId: string) => string | null,
): Fill[] {
  const result: Fill[] = [];
  for (const f of fills) {
    if (f.type === 'solid') {
      result.push(solidFill(f.color));
    } else if (f.type === 'image') {
      const imageHash = resolveImageHash?.(f.assetId);
      if (imageHash)
        result.push({
          paint: {
            type: 'image',
            imageHash,
            scaleMode: f.scaleMode ?? 'fill',
            ...(f.cropTransform ? { cropTransform: f.cropTransform } : {}),
          },
          opacity: 1,
          visible: true,
        });
    } else {
      const stops = f.stops.map((s) => ({ ...s, id: generateId() }));
      const paint =
        f.type === 'linear-gradient'
          ? {
              type: f.type,
              stops,
              angle: f.angle,
              ...(f.transform ? { transform: f.transform } : {}),
            }
          : { type: f.type, stops, center: f.center, radius: f.radius };
      result.push({ paint, opacity: 1, visible: true });
    }
  }
  return result;
}

/**
 * Convert captured borders to engine `Stroke[]`. A CSS border paints inside the
 * element's bounding box (which `rect` already measures), so it maps to an
 * `inside` stroke unless the capture says otherwise (an outline, a text's stroke). The captured color is normalized RGBA.
 */
export function convertStrokes(
  strokes: readonly WebStroke[] | undefined,
): Stroke[] {
  if (!strokes) return [];
  return strokes.map((s) => ({
    paint: { type: 'solid', color: s.color },
    weight: uniformValue(s.weight),
    opacity: 1,
    position: s.position ?? 'inside',
    visible: true,
    blendMode: 'normal',
    ...(s.style === 'dashed'
      ? { dashPattern: [s.weight * 2, s.weight] }
      : s.style === 'dotted'
        ? { dashPattern: [0, s.weight * 2], dashCap: 'round' as const }
        : {}),
  }));
}

type WebImageFill = Extract<WebFill, { type: 'image' }>;

/**
 * Return the first `image`-type fill (a CSS background-image) on a node, or
 * `undefined`. Web-import represents a background image as an engine `image`
 * NODE (not an `ImagePaint` fill) via node-type promotion in the converter,
 * mirroring the existing import converters.
 */
export function hasImageFill(
  fills: readonly WebFill[],
): WebImageFill | undefined {
  return fills.find((f): f is WebImageFill => f.type === 'image');
}
