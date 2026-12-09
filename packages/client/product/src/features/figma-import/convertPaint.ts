import { perSideValue, uniformValue } from '@repo/shared';
import type { FigmaPaint, FigmaMatrix, FigmaNodeChange } from './parseFigFile';
import {
  createColorStop,
  solidFill,
  type Fill,
  type Stroke,
  type StrokeCap,
  type StrokeWeight,
  type Paint,
  type RGBA,
  type ColorStop,
  type GradientTransform,
} from '@repo/paint';
import type { ImageFit, ImageCropTransform } from '@repo/engine/nodes';
import { convertBlendMode } from './convertBlendMode';
import type { PushWarning } from './importWarnings';
import {
  linearAngleFromTransform,
  radialGeometryFromTransform,
  angularGeometryFromTransform,
} from './gradientGeometry';

/** Decode both raw Kiwi/Plugin scalar sides and REST's grouped spelling. */
export function resolveFigmaStrokeWeight(
  source: Pick<
    FigmaNodeChange,
    | 'strokeWeight'
    | 'strokeTopWeight'
    | 'strokeRightWeight'
    | 'strokeBottomWeight'
    | 'strokeLeftWeight'
    | 'borderStrokeWeightsIndependent'
    | 'borderTopWeight'
    | 'borderRightWeight'
    | 'borderBottomWeight'
    | 'borderLeftWeight'
    | 'individualStrokeWeights'
  >,
): StrokeWeight {
  const uniform = source.strokeWeight ?? 1;
  const grouped = source.individualStrokeWeights;
  const kiwi = source.borderStrokeWeightsIndependent
    ? {
        top: source.borderTopWeight,
        right: source.borderRightWeight,
        bottom: source.borderBottomWeight,
        left: source.borderLeftWeight,
      }
    : undefined;
  const hasIndividual =
    grouped !== undefined ||
    kiwi !== undefined ||
    source.strokeTopWeight !== undefined ||
    source.strokeRightWeight !== undefined ||
    source.strokeBottomWeight !== undefined ||
    source.strokeLeftWeight !== undefined;
  if (!hasIndividual) return uniformValue(uniform);
  return perSideValue({
    top: source.strokeTopWeight ?? grouped?.top ?? kiwi?.top ?? uniform,
    right: source.strokeRightWeight ?? grouped?.right ?? kiwi?.right ?? uniform,
    bottom:
      source.strokeBottomWeight ?? grouped?.bottom ?? kiwi?.bottom ?? uniform,
    left: source.strokeLeftWeight ?? grouped?.left ?? kiwi?.left ?? uniform,
  });
}

/**
 * Figma's `gradientTransform` is a 2×3 affine mapping the node's normalized
 * [0,1]² box space INTO the gradient's parametric unit space — EXACTLY the
 * engine's `GradientTransform` convention. So it rides through unchanged
 * (row-major `[m00, m01, m02, m10, m11, m12]`), carrying the FULL authored
 * rotation / shear that the derived `angle`/`center`/`radius` down-projection
 * can't hold. Absent transform → no field (axis-aligned), preserving old files.
 */
function toGradientTransform(t: FigmaMatrix): GradientTransform {
  return [t.m00, t.m01, t.m02, t.m10, t.m11, t.m12];
}

function convertColor(color: {
  r: number;
  g: number;
  b: number;
  a: number;
}): RGBA {
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

function convertStops(
  stops: Array<{
    color: { r: number; g: number; b: number; a: number };
    position: number;
  }>,
): ColorStop[] {
  return stops.map((s) =>
    createColorStop({
      position: s.position,
      color: convertColor(s.color),
    }),
  );
}

// Figma encodes a gradient's orientation / position / scale in `paint.transform`
// (a 2×3 matrix mapping box space → gradient unit space), NOT in `rotation`
// (which is an image-paint field). `gradientGeometry` recovers the angle /
// center / radius our engine model holds. When no transform is present (older
// files / synthetic inputs) we fall back to the legacy `rotation` + centred
// defaults so prior behaviour is preserved.
function convertPaintType(paint: FigmaPaint): Paint | undefined {
  const type = paint.type;
  const t = paint.transform;

  if (type === 'SOLID') {
    if (!paint.color) return undefined;
    return { type: 'solid', color: convertColor(paint.color) };
  }

  // The raw 2×3 transform now rides onto the paint's `transform` field (the
  // fidelity ceiling — no more silent down-projection loss for rotated/sheared
  // gradients). The derived angle/center/radius are still computed for the
  // legacy fields the engine's non-render consumers read.
  const transform = t ? { transform: toGradientTransform(t) } : {};

  if (type === 'GRADIENT_LINEAR') {
    if (!paint.stops?.length) return undefined;
    return {
      type: 'linear-gradient',
      stops: convertStops(paint.stops),
      angle: t ? linearAngleFromTransform(t) : (paint.rotation ?? 0),
      ...transform,
    };
  }

  if (type === 'GRADIENT_RADIAL') {
    if (!paint.stops?.length) return undefined;
    const { center, radius } = t
      ? radialGeometryFromTransform(t)
      : { center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } };
    return {
      type: 'radial-gradient',
      stops: convertStops(paint.stops),
      center,
      radius,
      ...transform,
    };
  }

  if (type === 'GRADIENT_ANGULAR') {
    if (!paint.stops?.length) return undefined;
    const { center, angle } = t
      ? angularGeometryFromTransform(t)
      : { center: { x: 0.5, y: 0.5 }, angle: paint.rotation ?? 0 };
    return {
      type: 'angular-gradient',
      stops: convertStops(paint.stops),
      center,
      angle,
      ...transform,
    };
  }

  if (type === 'GRADIENT_DIAMOND') {
    if (!paint.stops?.length) return undefined;
    const { center, radius } = t
      ? radialGeometryFromTransform(t)
      : { center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } };
    return {
      type: 'diamond-gradient',
      stops: convertStops(paint.stops),
      center,
      radius,
      ...transform,
    };
  }

  return undefined;
}

export function convertFills(
  paints: FigmaPaint[] | undefined,
  push?: PushWarning,
  resolveImage?: (paint: FigmaPaint) => string | null,
): Fill[] {
  if (!paints) return [];

  const fills: Fill[] = [];
  for (const p of paints) {
    // Image fills aren't dropped — the node is promoted to an engine `image`
    // node instead (see convertNode), so no warning here.
    if (p.type === 'IMAGE') {
      const src = resolveImage?.(p);
      if (src) {
        const fit = convertImageFit(p.imageScaleMode);
        const extras = convertImageCropTile(p, fit, push);
        fills.push({
          paint: {
            type: 'image',
            imageHash: src,
            scaleMode:
              fit === 'contain' ? 'fit' : fit === 'cover' ? 'fill' : fit,
            ...(extras.cropTransform
              ? {
                  cropTransform: [...extras.cropTransform] as [
                    number,
                    number,
                    number,
                    number,
                    number,
                    number,
                  ],
                }
              : {}),
            ...(extras.tileScale !== undefined
              ? { tileScale: extras.tileScale }
              : {}),
          },
          opacity: p.opacity ?? 1,
          visible: p.visible !== false,
          blendMode: convertBlendMode(p.blendMode, push),
        });
      }
      continue;
    }
    // Emoji-sticker paints have no engine equivalent — surface the drop.
    if (p.type === 'EMOJI') {
      push?.(
        'Emoji fill',
        "An emoji sticker fill isn't supported and was dropped",
      );
      continue;
    }

    const paint = convertPaintType(p);
    if (!paint) {
      push?.('Fill', `An unsupported ${p.type ?? 'unknown'} fill was dropped`);
      continue;
    }

    const opacity = p.opacity ?? 1;
    const visible = p.visible !== false;
    const blendMode = convertBlendMode(p.blendMode, push);

    if (paint.type === 'solid') {
      fills.push(solidFill(paint.color, { opacity, visible, blendMode }));
      continue;
    }

    fills.push({ paint, opacity, visible, blendMode });
  }
  return fills;
}

/**
 * Map Figma's node-level `strokeCap` to the engine's `dashCap`. Figma's three
 * line-cap values map 1:1 (`NONE` → butt); its connector-only arrow caps
 * (`ARROW_LINES`, `ARROW_EQUILATERAL`, …) have no dash-cap equivalent and
 * degrade to `butt`.
 */
function convertStrokeCap(cap: string | undefined): StrokeCap {
  switch (cap) {
    case 'ROUND':
      return 'round';
    case 'SQUARE':
      return 'square';
    default:
      return 'butt';
  }
}

export function convertStrokes(
  paints: FigmaPaint[] | undefined,
  strokeWeight: StrokeWeight | number | undefined,
  strokeAlign: string | undefined,
  push?: PushWarning,
  dashPattern?: number[],
  strokeCap?: string,
): Stroke[] {
  if (!paints) return [];

  const weight =
    typeof strokeWeight === 'number' || strokeWeight === undefined
      ? uniformValue(strokeWeight ?? 1)
      : strokeWeight;

  const positionMap: Record<string, 'inside' | 'outside' | 'center'> = {
    INSIDE: 'inside',
    OUTSIDE: 'outside',
    CENTER: 'center',
  };

  // Node-level dash + cap apply to every stroke paint of the node.
  const dash =
    dashPattern && dashPattern.length > 0 ? [...dashPattern] : undefined;
  const cap = convertStrokeCap(strokeCap);

  const strokes: Stroke[] = [];
  for (const p of paints) {
    // Unlike fills, an image/emoji STROKE isn't representable at all (no node
    // promotion applies to strokes) — surface it rather than dropping silently.
    if (p.type === 'IMAGE' || p.type === 'EMOJI') {
      push?.(
        'Stroke',
        `A ${p.type === 'IMAGE' ? 'image' : 'emoji'} stroke isn't supported and was dropped`,
      );
      continue;
    }

    const paint = convertPaintType(p);
    if (!paint) {
      push?.(
        'Stroke',
        `An unsupported ${p.type ?? 'unknown'} stroke was dropped`,
      );
      continue;
    }

    strokes.push({
      paint,
      weight,
      opacity: p.opacity ?? 1,
      position: positionMap[strokeAlign ?? 'CENTER'] ?? 'center',
      visible: p.visible !== false,
      blendMode: convertBlendMode(p.blendMode, push),
      // Only attach dash fields when the node is actually dashed, so a plain
      // stroke stays solid (absent = solid). A non-butt cap only matters when
      // dashed, so it too rides only on dashed strokes.
      ...(dash ? { dashPattern: dash, dashCap: cap } : {}),
    });
  }
  return strokes;
}

/**
 * Map Figma's `imageScaleMode` to the engine's `ImageComponent.fit`.
 *
 * Beware the terminology clash: Figma's `FILL` means "scale to fill the box,
 * cropping the overflow" — that is CSS `object-fit: cover`, NOT the engine's
 * `'fill'` (which STRETCHES and distorts). Figma's default scale mode is `FILL`,
 * so an absent value maps to `cover` too. `CROP` / `TILE` now map faithfully to
 * the engine's `'crop'` / `'tile'` (P3) instead of collapsing to `cover` — the
 * crop sub-rect and tile scale ride along via `convertImageCropTile`.
 */
export function convertImageFit(scaleMode: string | undefined): ImageFit {
  switch (scaleMode) {
    case 'FIT':
      return 'contain';
    case 'CROP':
      return 'crop';
    case 'TILE':
      return 'tile';
    case 'FILL':
      return 'cover';
    default:
      return 'cover';
  }
}

/**
 * The crop / tile extras for an image paint, keyed to the resolved `fit`. Figma
 * stores an image's crop as a 2×3 affine in the paint's `transform` (used under
 * CROP) and its tile repetition in `scale` (used under TILE), so those map onto
 * the engine's `cropTransform` (`[m00, m01, m02, m10, m11, m12]`) and
 * `tileScale`. Returns an empty object for the other fit modes.
 *
 * NOTE (follow-up): Figma's 7 tone `filters` (exposure/contrast/… → the
 * engine's `adjustments`) are NOT extracted here — the `.fig` kiwi Paint field
 * names for them aren't surfaced by the parser yet. The engine/wire/UI carry
 * `adjustments` end-to-end; wiring the `.fig` extraction is a follow-up once
 * the kiwi field names are verified against a real file.
 */
export function convertImageCropTile(
  paint: FigmaPaint,
  fit: ImageFit,
  push?: PushWarning,
): { cropTransform?: ImageCropTransform; tileScale?: number } {
  if (fit === 'crop') {
    if (paint.transform) {
      const t = paint.transform;
      return { cropTransform: [t.m00, t.m01, t.m02, t.m10, t.m11, t.m12] };
    }
    // A CROP scale mode with no crop transform — the sub-rect is lost, so the
    // image falls back to a plain crop-fit with no offset. Surface the drop.
    push?.(
      'Image',
      'A cropped image had no crop transform — its crop region was dropped',
    );
  }
  if (fit === 'tile') {
    if (typeof paint.scale === 'number' && paint.scale > 0) {
      return { tileScale: paint.scale };
    }
    // A TILE scale mode with a missing / non-positive scale — the repetition
    // can't be derived, so the tiling is dropped. Surface it.
    push?.(
      'Image',
      'A tiled image had no positive tile scale — its tiling was dropped',
    );
  }
  return {};
}

export function hasImageFill(
  paints: FigmaPaint[] | undefined,
): FigmaPaint | undefined {
  if (!paints) return undefined;
  return paints.find((p) => p.type === 'IMAGE');
}
