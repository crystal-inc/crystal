import {
  expandCornerValue,
  isLegacyImageHash,
  isPerCornerValue,
  isStoredImageKey,
  uniformCorners,
  uniformValue,
  uniformValueOrNull,
} from '@repo/shared';
import { cropTransformIsIdentity, type BaseNode } from '../nodes/types';
import { imageAdjustmentsAreNeutral } from '@repo/paint';
import { hasComponent } from '../nodes/guards';
import { getGeometryConfig } from '../nodes/typeConfig';
import { drawnCornerRadii } from '../geometry/borderGeometry';
import { nodeToSubPaths } from '../paths';
import { fmt } from './format';
import { imageRenderingAttr } from './imageRenderingAttr';
import { escapeXmlAttr } from './escapeXml';
import {
  fillToAttrs,
  strokeToAttrs,
  strokeBorderPathMarkup,
} from './emitPaint';
import { subPathsToPathD, roundedRectPathD } from './emitPath';
import { emitTextBody } from './emitText';
import type { SerializeContext } from './context';

/**
 * The node's OWN body markup, geometry / text / image, in node-local coords.
 * Does NOT include children or the group wrapper (the walker in `serialize.ts`
 * owns those). Returns `''` for a body-less node (e.g. slice).
 */
export function emitShapeBody(node: BaseNode, ctx: SerializeContext): string {
  if (hasComponent(node, 'text')) return emitTextBody(node, ctx);
  if (hasComponent(node, 'image')) return emitImageBody(node, ctx);
  return emitGeometryBody(node, ctx);
}

function emitImageBody(node: BaseNode, ctx: SerializeContext): string {
  if (!hasComponent(node, 'image')) return '';
  const t = node.components.transform;
  const img = node.components.image;
  const resolved = ctx.image?.(img.src);
  if (
    resolved === null &&
    (isStoredImageKey(img.src) || isLegacyImageHash(img.src))
  ) {
    ctx.addDegradation('image-asset-missing', 'Image asset is unavailable');
    return '';
  }

  // The SVG `<image>` carries only `src` + the node box; every other image
  // attribute is dropped (the output stretches to the box regardless). Rule 2
  // (never-silent): record each dropped attribute as its own degradation.
  if (img.fit !== 'fill') {
    ctx.addDegradation(
      'image-attributes-dropped',
      `image fit "${img.fit}" approximated as stretch`,
    );
  }
  if (!imageAdjustmentsAreNeutral(img.adjustments)) {
    ctx.addDegradation(
      'image-attributes-dropped',
      'image tone adjustments dropped',
    );
  }
  if (
    img.cropTransform !== undefined &&
    !cropTransformIsIdentity(img.cropTransform)
  ) {
    ctx.addDegradation('image-attributes-dropped', 'image crop dropped');
  }
  if (img.tileScale !== undefined && img.tileScale !== 1) {
    ctx.addDegradation(
      'image-attributes-dropped',
      `image tile scale ${img.tileScale} dropped`,
    );
  }

  // preserveAspectRatio="none" mirrors the default 'fill' fit (stretch to box).
  return `<image href="${escapeXmlAttr(resolved ?? img.src)}" x="0" y="0" width="${fmt(t.width, ctx.precision)}" height="${fmt(t.height, ctx.precision)}" preserveAspectRatio="none"${imageRenderingAttr(img.scaling)}/>`;
}

interface Geometry {
  tag: string;
  attrs: string;
  /** Present only for `evenodd`; SVG's `nonzero` default is left implicit. */
  fillRule?: 'evenodd';
}

function geometry(
  node: BaseNode,
  ctx: SerializeContext,
  reportApproximation = true,
): Geometry | null {
  const t = node.components.transform;
  const p = ctx.precision;
  switch (getGeometryConfig(node).primitive) {
    case 'rect':
      return rectGeometry(node, ctx, reportApproximation);
    case 'ellipse':
      return {
        tag: 'ellipse',
        attrs: `cx="${fmt(t.width / 2, p)}" cy="${fmt(t.height / 2, p)}" rx="${fmt(t.width / 2, p)}" ry="${fmt(t.height / 2, p)}"`,
      };
    case 'polyline': {
      const d = subPathsToPathD(nodeToSubPaths(node), p);
      return d ? { tag: 'path', attrs: `d="${d}"` } : null;
    }
    case 'path': {
      const d = subPathsToPathD(nodeToSubPaths(node), p);
      if (!d) return null;
      const rule = hasComponent(node, 'path')
        ? node.components.path.fillRule
        : 'nonzero';
      return {
        tag: 'path',
        attrs: `d="${d}"`,
        fillRule: rule === 'evenodd' ? 'evenodd' : undefined,
      };
    }
    case 'radial': {
      // Polygon / star: emit the derived contour as a nonzero-fill path.
      const d = subPathsToPathD(nodeToSubPaths(node), p);
      return d ? { tag: 'path', attrs: `d="${d}"` } : null;
    }
    case 'none':
      return null;
  }
}

function rectGeometry(
  node: BaseNode,
  ctx: SerializeContext,
  reportApproximation: boolean,
): Geometry {
  const t = node.components.transform;
  const p = ctx.precision;
  const box = `x="0" y="0" width="${fmt(t.width, p)}" height="${fmt(t.height, p)}"`;

  // Corner smoothing (squircle) is drawn as a plain rounded corner: a still-drawn
  // approximation the pure engine can't bake. Never-silent: the loss is REPORTED as
  // an `approximated` outcome (the rounded geometry is DRAWN, but not the squircle).
  if (
    reportApproximation &&
    hasComponent(node, 'cornerSmoothing') &&
    node.components.cornerSmoothing.cornerSmoothing > 0
  ) {
    ctx.addDegradation(
      'squircle-approximated',
      'corner smoothing approximated as rounded corners',
      'approximated',
    );
  }

  const radius = hasComponent(node, 'cornerRadius')
    ? node.components.cornerRadius.cornerRadius
    : uniformValue(0);
  const requested = isPerCornerValue(radius)
    ? expandCornerValue(radius)
    : uniformCorners(uniformValueOrNull(radius)!);

  // What the shape is actually drawn with, before choosing how to write it.
  // `<rect rx ry>` carries SVG's OWN clamp (rx to half the width and ry to
  // half the height, INDEPENDENTLY) which would re-round a circular corner the
  // short edge cuts into an ellipse stretched along the long one. Writing the
  // reduced corner leaves that clamp nothing to do, so the export agrees with
  // the canvas and with the border drawn around it.
  const drawn = drawnCornerRadii(
    { width: t.width, height: t.height },
    requested,
  );
  const uniform =
    drawn.topLeft === drawn.topRight &&
    drawn.topRight === drawn.bottomRight &&
    drawn.bottomRight === drawn.bottomLeft;

  if (uniform) {
    const rr =
      drawn.topLeft > 0
        ? ` rx="${fmt(drawn.topLeft, p)}" ry="${fmt(drawn.topLeft, p)}"`
        : '';
    return { tag: 'rect', attrs: `${box}${rr}` };
  }
  return {
    tag: 'path',
    attrs: `d="${roundedRectPathD(t.width, t.height, requested, p)}"`,
  };
}

/** The node-local silhouette used when a container clips only its descendants.
 * It reuses the body's geometry without paints or a second degradation report. */
export function emitShapeSilhouette(
  node: BaseNode,
  ctx: SerializeContext,
): string {
  const geom = geometry(node, ctx, false);
  return geom ? `<${geom.tag} ${geom.attrs}/>` : '';
}

function emitGeometryBody(node: BaseNode, ctx: SerializeContext): string {
  const geom = geometry(node, ctx);
  if (!geom) return '';

  if (hasComponent(node, 'endpoints')) {
    const a = node.components.endpoints;
    if (a.start !== 'none' || a.end !== 'none') {
      ctx.addDegradation(
        'arrowhead-unsupported',
        'line/arrow endpoints not emitted as geometry',
      );
    }
  }

  const strokes = hasComponent(node, 'strokes')
    ? node.components.strokes.strokes
    : [];
  const fillAttrs = (
    hasComponent(node, 'fills') ? node.components.fills.fills : []
  )
    .map((f) => fillToAttrs(f, ctx))
    .filter((x): x is string => x !== null);
  // Uniform strokes fold onto the geometry element; a PER-SIDE stroke is its own
  // filled even-odd border contour path (matches the render), so it's split out.
  const strokeAttrs = strokes
    .filter((s) => s.weight.kind !== 'per-side')
    .map((s) => strokeToAttrs(s, ctx))
    .filter((x): x is string => x !== null);
  const borderPaths = strokes
    .map((s) => strokeBorderPathMarkup(node, s, ctx))
    .filter((x): x is string => x !== null);

  const rule = geom.fillRule ? ` fill-rule="${geom.fillRule}"` : '';

  // Common case: no per-side borders, at most one fill and one stroke fold into
  // a single element.
  if (
    borderPaths.length === 0 &&
    fillAttrs.length <= 1 &&
    strokeAttrs.length <= 1
  ) {
    const fill = fillAttrs[0] ?? 'fill="none"';
    const stroke = strokeAttrs[0] ? ` ${strokeAttrs[0]}` : '';
    return `<${geom.tag} ${geom.attrs} ${fill}${stroke}${rule}/>`;
  }

  // Multiple fills/strokes stack as separate coincident elements (bottom→top),
  // with per-side border contour paths painted on top.
  const layers: string[] = [];
  for (const fill of fillAttrs)
    layers.push(`<${geom.tag} ${geom.attrs} ${fill} stroke="none"${rule}/>`);
  for (const stroke of strokeAttrs)
    layers.push(`<${geom.tag} ${geom.attrs} fill="none" ${stroke}${rule}/>`);
  layers.push(...borderPaths);
  return layers.join('');
}
