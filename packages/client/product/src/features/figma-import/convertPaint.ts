import { uniformValue } from '@repo/shared';
import type { FigmaPaint, FigmaMatrix } from './parseFigFile';
import {
  createColorStop,
  solidFill,
  type Fill,
  type Stroke,
  type StrokeCap,
  type Paint,
  type RGBA,
  type ColorStop,
  type GradientTransform,
} from '@repo/paint';
import type { ImageFit, ImageCropTransform } from '@repo/engine/nodes';
import {
  FIGMA_IMAGE_SCALE_MODES,
  figmaAffineToFlat6,
  readFigmaPaintKind,
  readFigmaScaleMode,
  readFigmaStrokeAlign,
  readFigmaStrokeCap,
  type FigmaPaintKindReadingName,
} from '@crystal/universal-plugin/vocabulary/figma';
import { convertBlendMode } from './convertBlendMode';
import type { PushWarning } from './importWarnings';
import {
  linearAngleFromTransform,
  radialGeometryFromTransform,
  angularGeometryFromTransform,
} from './gradientGeometry';

/**
 * Figma's `gradientTransform` is a 2×3 affine mapping the node's normalized
 * [0,1]² box space INTO the gradient's parametric unit space — EXACTLY the
 * engine's `GradientTransform` convention. So it rides through unchanged,
 * carrying the FULL authored rotation / shear that the derived
 * `angle`/`center`/`radius` down-projection can't hold. Absent transform → no
 * field (axis-aligned), preserving old files.
 *
 * The `.fig` file format spells the matrix as six named fields and the Plugin API
 * spells it as two rows of three, so each side adapts its own input shape here —
 * but the ORDER those six numbers flatten into is the same decision on both, and
 * drift in it would be invisible, so the flattening itself comes from the shared
 * table.
 */
function toGradientTransform(t: FigmaMatrix): GradientTransform {
  return figmaAffineToFlat6([
    [t.m00, t.m01, t.m02],
    [t.m10, t.m11, t.m12],
  ]);
}

function convertColor(color: { r: number; g: number; b: number; a: number }): RGBA {
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

function convertStops(stops: Array<{ color: { r: number; g: number; b: number; a: number }; position: number }>): ColorStop[] {
  return stops.map((s) => createColorStop({
    position: s.position,
    color: convertColor(s.color),
  }));
}

// Figma encodes a gradient's orientation / position / scale in `paint.transform`
// (a 2×3 matrix mapping box space → gradient unit space), NOT in `rotation`
// (which is an image-paint field). `gradientGeometry` recovers the angle /
// center / radius our engine model holds. When no transform is present (older
// files / synthetic inputs) we fall back to the legacy `rotation` + centred
// defaults so prior behaviour is preserved.
//
// WHICH Figma paint type is which comes from the shared table, so this file and
// the sync SDK's figma converter cannot come to disagree about a paint kind — and
// so that a kind only this side reads (angular, diamond, the `.fig`-only emoji
// sticker) is NAMED there as such rather than being silently absent from one of
// the two lists.
function convertPaintType(paint: FigmaPaint): Paint | undefined {
  const kind = paint.type === undefined ? undefined : readFigmaPaintKind(paint.type);
  const t = paint.transform;

  if (kind === 'solid') {
    if (!paint.color) return undefined;
    return { type: 'solid', color: convertColor(paint.color) };
  }

  // The raw 2×3 transform now rides onto the paint's `transform` field (the
  // fidelity ceiling — no more silent down-projection loss for rotated/sheared
  // gradients). The derived angle/center/radius are still computed for the
  // legacy fields the engine's non-render consumers read.
  const transform = t ? { transform: toGradientTransform(t) } : {};

  if (kind === 'linear-gradient') {
    if (!paint.stops?.length) return undefined;
    return {
      type: 'linear-gradient',
      stops: convertStops(paint.stops),
      angle: t ? linearAngleFromTransform(t) : (paint.rotation ?? 0),
      ...transform,
    };
  }

  if (kind === 'radial-gradient') {
    if (!paint.stops?.length) return undefined;
    const { center, radius } = t
      ? radialGeometryFromTransform(t)
      : { center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } };
    return { type: 'radial-gradient', stops: convertStops(paint.stops), center, radius, ...transform };
  }

  if (kind === 'angular-gradient') {
    if (!paint.stops?.length) return undefined;
    const { center, angle } = t
      ? angularGeometryFromTransform(t)
      : { center: { x: 0.5, y: 0.5 }, angle: paint.rotation ?? 0 };
    return { type: 'angular-gradient', stops: convertStops(paint.stops), center, angle, ...transform };
  }

  if (kind === 'diamond-gradient') {
    if (!paint.stops?.length) return undefined;
    const { center, radius } = t
      ? radialGeometryFromTransform(t)
      : { center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } };
    return { type: 'diamond-gradient', stops: convertStops(paint.stops), center, radius, ...transform };
  }

  return undefined;
}

/** True when a `.fig` paint is the kind named — asked through the shared table. */
function isPaintKind(paint: FigmaPaint, kind: FigmaPaintKindReadingName): boolean {
  return paint.type !== undefined && readFigmaPaintKind(paint.type) === kind;
}

export function convertFills(paints: FigmaPaint[] | undefined, push?: PushWarning): Fill[] {
  if (!paints) return [];

  const fills: Fill[] = [];
  for (const p of paints) {
    // Image fills aren't dropped — the node is promoted to an engine `image`
    // node instead (see convertNode), so no warning here.
    if (isPaintKind(p, 'image')) continue;
    // Emoji-sticker paints have no engine equivalent — surface the drop.
    if (isPaintKind(p, 'emoji')) {
      push?.('Emoji fill', "An emoji sticker fill isn't supported and was dropped");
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
 * Map Figma's node-level `strokeCap` to the engine's `dashCap` through the shared
 * table: the three line caps map 1:1 (`NONE` → butt) and Figma's endpoint
 * decorations (`ARROW_LINES`, `TRIANGLE_FILLED`, …) have no dash-cap equivalent
 * and read as `butt`. A cap no row accounts for falls back to `butt` too, which is
 * what the sync SDK's converter does with the same input — an endpoint decoration
 * is not the stroke, so losing one is not worth refusing the stroke over.
 */
function convertStrokeCap(cap: string | undefined): StrokeCap {
  return (cap === undefined ? undefined : readFigmaStrokeCap(cap)) ?? 'butt';
}

export function convertStrokes(
  paints: FigmaPaint[] | undefined,
  strokeWeight: number | undefined,
  strokeAlign: string | undefined,
  push?: PushWarning,
  dashPattern?: number[],
  strokeCap?: string,
): Stroke[] {
  if (!paints) return [];

  // Node-level dash + cap apply to every stroke paint of the node. An alignment
  // no row accounts for reads as `center`, which is Figma's own default and what
  // the sync SDK's converter does with the same input.
  const dash = dashPattern && dashPattern.length > 0 ? [...dashPattern] : undefined;
  const cap = convertStrokeCap(strokeCap);
  const position = (strokeAlign === undefined ? undefined : readFigmaStrokeAlign(strokeAlign)) ?? 'center';

  const strokes: Stroke[] = [];
  for (const p of paints) {
    // Unlike fills, an image/emoji STROKE isn't representable at all (no node
    // promotion applies to strokes) — surface it rather than dropping silently.
    if (isPaintKind(p, 'image') || isPaintKind(p, 'emoji')) {
      push?.('Stroke', `A ${isPaintKind(p, 'image') ? 'image' : 'emoji'} stroke isn't supported and was dropped`);
      continue;
    }

    const paint = convertPaintType(p);
    if (!paint) {
      push?.('Stroke', `An unsupported ${p.type ?? 'unknown'} stroke was dropped`);
      continue;
    }

    strokes.push({
      paint,
      weight: uniformValue(strokeWeight ?? 1),
      opacity: p.opacity ?? 1,
      position,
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
 * Map Figma's `imageScaleMode` to the engine's `ImageComponent.fit` through the
 * shared table, which carries BOTH readings of the same decision side by side —
 * the sync SDK's neutral word and the CSS `object-fit` word the engine uses.
 *
 * That is the reason the table has two columns rather than the two sides each
 * keeping their own: the terminology clashes. Figma's `FILL` means "scale to fill
 * the box, cropping the overflow", which is CSS `object-fit: cover` and NOT the
 * engine's `'fill'` (which STRETCHES and distorts). Figma's default scale mode is
 * `FILL`, so an absent — or unrecognised — value reads as `cover` too. The crop
 * sub-rect and tile scale ride along via `convertImageCropTile`.
 */
export function convertImageFit(scaleMode: string | undefined): ImageFit {
  const mode = scaleMode === undefined ? undefined : readFigmaScaleMode(scaleMode);
  return mode === undefined ? 'cover' : FIGMA_IMAGE_SCALE_MODES[mode].fit;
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
    push?.('Image', 'A cropped image had no crop transform — its crop region was dropped');
  }
  if (fit === 'tile') {
    if (typeof paint.scale === 'number' && paint.scale > 0) {
      return { tileScale: paint.scale };
    }
    // A TILE scale mode with a missing / non-positive scale — the repetition
    // can't be derived, so the tiling is dropped. Surface it.
    push?.('Image', 'A tiled image had no positive tile scale — its tiling was dropped');
  }
  return {};
}

export function hasImageFill(paints: FigmaPaint[] | undefined): FigmaPaint | undefined {
  if (!paints) return undefined;
  return paints.find((p) => isPaintKind(p, 'image'));
}
