import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type { Fill, Stroke, Effect, Paint, RGBA, ColorStop } from '@repo/paint';
import { rgbaToHex } from '@repo/paint';
import type { BaseNode, SubPath } from '../../nodes/types';
import { hasComponent } from '../../nodes/guards';
import { getGeometryConfig } from '../../nodes/typeConfig';
import { readPlainText } from '../../nodes/text/plainText';
import { DEFAULT_FONT_FAMILY } from '../../nodes/text/fontDefaults';
import type { SceneGraphLike } from '../../scene/SceneGraphLike';
import { getWorldTransform } from '../../geometry/worldTransform';
import { computeCombinedBounds } from '../../geometry/transform';
import { subPathsToD } from './subPathsToD';

/**
 * Render a set of nodes (and their descendants) to a standalone SVG string.
 *
 * Coverage / documented fallbacks (v1):
 *  - Shape dispatch reads `getGeometryConfig(node).primitive` (never `node.type`):
 *    `rect` → `<rect>` (with `rx`/`ry` for cornerRadius), `ellipse` → `<ellipse>`,
 *    `path` → `<path d>` (from `subPaths` via `subPathsToD`), `polyline`
 *    (line/arrow) → `<path>`, `none` (text/slice/section) handled specially.
 *  - Text → minimal `<text>` with the plain text (`readPlainText`) and
 *    APPROXIMATE font-size / family taken from the first run's marks. Per-run
 *    styling, alignment, and wrapping are NOT reproduced.
 *  - Image nodes and image fills → a neutral grey placeholder rect. No raster
 *    bytes are embedded in v1.
 *  - Solid paint → `fill`/`stroke` hex + `*-opacity`. Linear / radial gradients
 *    → `<linearGradient>` / `<radialGradient>` defs. Angular / diamond gradients
 *    have no SVG primitive → fall back to the FIRST stop as a solid (documented).
 *  - `dropShadow` effect → `<filter><feDropShadow></filter>`. `innerShadow`,
 *    `blur`, `backgroundBlur` are SKIPPED (documented — no faithful 1:1 SVG
 *    mapping without compositing gymnastics out of scope for v1).
 *  - Frames / sections with `clipContent` → a `<clipPath>` clipping descendants.
 *  - World positioning via `getWorldTransform` (additive ancestor offsets, no
 *    ancestor-rotation propagation — mirrors the engine's transform model);
 *    node rotation → `transform="rotate(deg cx cy)"`.
 *  - Root `<svg>` is sized to the union bounds of the exported nodes with a
 *    matching `viewBox`.
 *
 * Returns `''` when no requested id resolves to a node.
 */
export function renderNodesToSVG(graph: SceneGraphLike, ids: readonly string[]): string {
  const roots = ids.filter((id) => graph.getNode(id) !== undefined);
  if (roots.length === 0) return '';

  const bounds = computeCombinedBounds(graph, new Set(roots));
  const ctx: RenderContext = { graph, defs: [], defCounter: 0 };

  const body = roots.map((id) => renderNode(ctx, id)).join('');

  const x = round(bounds.x);
  const y = round(bounds.y);
  const w = round(bounds.width);
  const h = round(bounds.height);

  const defsBlock = ctx.defs.length > 0 ? `<defs>${ctx.defs.join('')}</defs>` : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" ` +
    `viewBox="${x} ${y} ${w} ${h}">${defsBlock}${body}</svg>`
  );
}

interface RenderContext {
  graph: SceneGraphLike;
  defs: string[];
  defCounter: number;
}

function renderNode(ctx: RenderContext, id: string): string {
  const node = ctx.graph.getNode(id);
  if (!node) return '';
  if (hasComponent(node, 'appearance') && node.components.appearance.visible === false) {
    return '';
  }

  const world = getWorldTransform(ctx.graph, id);
  const { width, height } = node.components.transform;
  const opacity = node.components.appearance?.opacity ?? 1;

  const filterRef = buildShadowFilter(ctx, node);
  const groupAttrs: string[] = [];
  if (opacity !== 1) groupAttrs.push(`opacity="${round(opacity)}"`);
  if (world.rotation !== 0) {
    const cx = round(world.x + width / 2);
    const cy = round(world.y + height / 2);
    groupAttrs.push(`transform="rotate(${round(world.rotation)} ${cx} ${cy})"`);
  }
  if (filterRef) groupAttrs.push(`filter="url(#${filterRef})"`);

  const self = renderShape(ctx, node, world.x, world.y, width, height);

  // Children: frames / sections (anything with a children component). Render
  // descendants and, when clipping is on, wrap them in a clipPath reference.
  let childMarkup = '';
  if (hasComponent(node, 'children')) {
    const childIds = ctx.graph.getChildIds(id);
    childMarkup = childIds.map((childId) => renderNode(ctx, childId)).join('');

    if (node.components.children.clipContent === true && childMarkup.length > 0) {
      const clipId = `clip-${ctx.defCounter++}`;
      ctx.defs.push(
        `<clipPath id="${clipId}"><rect x="${round(world.x)}" y="${round(world.y)}" ` +
          `width="${round(width)}" height="${round(height)}"/></clipPath>`,
      );
      childMarkup = `<g clip-path="url(#${clipId})">${childMarkup}</g>`;
    }
  }

  const inner = self + childMarkup;
  if (groupAttrs.length === 0) return inner;
  return `<g ${groupAttrs.join(' ')}>${inner}</g>`;
}

function renderShape(
  ctx: RenderContext,
  node: BaseNode,
  x: number,
  y: number,
  width: number,
  height: number,
): string {
  const primitive = getGeometryConfig(node).primitive;

  // Image NODE → placeholder rect (no raster embedding in v1).
  if (hasComponent(node, 'image')) {
    return placeholderRect(x, y, width, height);
  }

  if (hasComponent(node, 'text')) {
    return renderText(node, x, y);
  }

  const paintAttrs = buildPaintAttrs(ctx, node);

  switch (primitive) {
    case 'rect': {
      const radius = cornerRadiusAttr(node);
      return `<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}"${radius}${paintAttrs}/>`;
    }
    case 'ellipse': {
      const rx = round(width / 2);
      const ry = round(height / 2);
      const cx = round(x + width / 2);
      const cy = round(y + height / 2);
      return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${paintAttrs}/>`;
    }
    case 'path': {
      const d = pathD(node, x, y);
      return `<path d="${d}"${paintAttrs}/>`;
    }
    case 'polyline': {
      const d = polylineD(node, x, y);
      return `<path d="${d}" fill="none"${strokeOnly(paintAttrs)}/>`;
    }
    case 'none':
    default:
      // slice / section / anything geometry-less: emit a bare rect ONLY if it
      // carries paint (sections have a subtle background). Slices are markers.
      if (hasComponent(node, 'fills') && node.components.fills.fills.length > 0) {
        return `<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}"${paintAttrs}/>`;
      }
      return '';
  }
}

function pathD(node: BaseNode, x: number, y: number): string {
  if (!hasComponent(node, 'path')) return '';
  const offset = offsetSubPaths(node.components.path.subPaths, x, y);
  return subPathsToD(offset);
}

function polylineD(node: BaseNode, x: number, y: number): string {
  if (!hasComponent(node, 'points')) return '';
  const pts = node.components.points.points;
  if (pts.length === 0) return '';
  const cmds = pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'} ${round(x + px)} ${round(y + py)}`);
  return cmds.join(' ');
}

/** Translate sub-path vertices into world space (handles are relative — unchanged). */
function offsetSubPaths(subPaths: readonly SubPath[], dx: number, dy: number): SubPath[] {
  return subPaths.map((sub) => ({
    closed: sub.closed,
    vertices: sub.vertices.map((v) => ({
      ...v,
      x: v.x + dx,
      y: v.y + dy,
    })),
  }));
}

// --- Paint -----------------------------------------------------------------

function buildPaintAttrs(ctx: RenderContext, node: BaseNode): string {
  const attrs: string[] = [];

  const fill = firstVisible(hasComponent(node, 'fills') ? node.components.fills.fills : []);
  if (fill) {
    attrs.push(...paintToFillAttrs(ctx, fill));
  } else {
    attrs.push('fill="none"');
  }

  const stroke = firstVisible(hasComponent(node, 'strokes') ? node.components.strokes.strokes : []);
  if (stroke) {
    attrs.push(...strokeToAttrs(ctx, stroke));
  }

  return attrs.length > 0 ? ' ' + attrs.join(' ') : '';
}

function firstVisible<T extends { visible: boolean }>(items: readonly T[]): T | undefined {
  return items.find((item) => item.visible);
}

function paintToFillAttrs(ctx: RenderContext, fill: Fill): string[] {
  const ref = paintReference(ctx, fill.paint);
  const attrs = [`fill="${ref.value}"`];
  const alpha = ref.alpha * fill.opacity;
  if (alpha !== 1) attrs.push(`fill-opacity="${round(alpha)}"`);
  return attrs;
}

function strokeToAttrs(ctx: RenderContext, stroke: Stroke): string[] {
  const ref = paintReference(ctx, stroke.paint);
  const attrs = [`stroke="${ref.value}"`, `stroke-width="${round(stroke.width)}"`];
  const alpha = ref.alpha * stroke.opacity;
  if (alpha !== 1) attrs.push(`stroke-opacity="${round(alpha)}"`);
  return attrs;
}

/** Keep only the stroke-* attrs from a paint-attr string (used for polylines). */
function strokeOnly(paintAttrs: string): string {
  const tokens = paintAttrs.trim().split(' ');
  const kept = tokens.filter((t) => t.startsWith('stroke'));
  return kept.length > 0 ? ' ' + kept.join(' ') : '';
}

interface PaintRef {
  /** `#rrggbb` or `url(#id)`. */
  value: string;
  /** Color alpha to fold into fill-/stroke-opacity (1 for gradient refs). */
  alpha: number;
}

function paintReference(ctx: RenderContext, paint: Paint): PaintRef {
  if (paint.type === 'solid') {
    return { value: rgbaToHex(paint.color), alpha: paint.color.a };
  }

  if (paint.type === 'image') {
    // ImagePaint → neutral grey (no raster embedding in v1).
    return { value: '#cccccc', alpha: 1 };
  }

  if (paint.type === 'linear-gradient') {
    const id = `grad-${ctx.defCounter++}`;
    const [x1, y1, x2, y2] = linearGradientCoords(paint.angle);
    ctx.defs.push(
      `<linearGradient id="${id}" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}">` +
        stopsMarkup(paint.stops) +
        `</linearGradient>`,
    );
    return { value: `url(#${id})`, alpha: 1 };
  }

  if (paint.type === 'radial-gradient') {
    const id = `grad-${ctx.defCounter++}`;
    ctx.defs.push(
      `<radialGradient id="${id}" cx="${round(paint.center.x)}" cy="${round(paint.center.y)}" ` +
        `r="${round(Math.max(paint.radius.x, paint.radius.y))}">` +
        stopsMarkup(paint.stops) +
        `</radialGradient>`,
    );
    return { value: `url(#${id})`, alpha: 1 };
  }

  // Angular / diamond gradients have no SVG primitive → first stop as solid.
  const first = paint.stops[0];
  if (first) return { value: rgbaToHex(first.color), alpha: first.color.a };
  return { value: '#000000', alpha: 1 };
}

/** Map a gradient angle (deg, 0 = left→right) to objectBoundingBox endpoints. */
function linearGradientCoords(angleDeg: number): [number, number, number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  // Center the gradient line on (0.5, 0.5) within the bounding box.
  const x1 = 0.5 - dx / 2;
  const y1 = 0.5 - dy / 2;
  const x2 = 0.5 + dx / 2;
  const y2 = 0.5 + dy / 2;
  return [x1, y1, x2, y2];
}

function stopsMarkup(stops: readonly ColorStop[]): string {
  return stops
    .map((s) => {
      const color = rgbaToHex(s.color);
      const op = s.color.a !== 1 ? ` stop-opacity="${round(s.color.a)}"` : '';
      return `<stop offset="${round(s.position)}" stop-color="${color}"${op}/>`;
    })
    .join('');
}

// --- Effects ---------------------------------------------------------------

/** Build a `<filter>` def for the first visible dropShadow; returns its id or ''. */
function buildShadowFilter(ctx: RenderContext, node: BaseNode): string {
  if (!hasComponent(node, 'effects')) return '';
  const shadow = node.components.effects.effects.find(
    (e: Effect) => e.visible && e.type === 'dropShadow',
  );
  if (!shadow) return '';

  const id = `shadow-${ctx.defCounter++}`;
  const dx = round(shadow.offset?.x ?? 0);
  const dy = round(shadow.offset?.y ?? 0);
  const blur = round((shadow.radius ?? 0) / 2);
  const color = rgbaToHex(shadow.color ?? ({ r: 0, g: 0, b: 0, a: 1 } as RGBA));
  const alpha = round(shadow.color?.a ?? 1);
  ctx.defs.push(
    `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">` +
      `<feDropShadow dx="${dx}" dy="${dy}" stdDeviation="${blur}" flood-color="${color}" flood-opacity="${alpha}"/>` +
      `</filter>`,
  );
  return id;
}

// --- Text ------------------------------------------------------------------

function renderText(node: BaseNode, x: number, y: number): string {
  if (!hasComponent(node, 'text')) return '';
  const text = escapeXml(readPlainText(node.components.text.doc));
  const { fontSize, fontFamily } = firstRunFont(node.components.text.doc);
  // Baseline ≈ x, y + fontSize (approximate — see file-level doc).
  const bx = round(x);
  const by = round(y + fontSize);
  return (
    `<text x="${bx}" y="${by}" font-family="${escapeXml(fontFamily)}" font-size="${round(fontSize)}">` +
    text +
    `</text>`
  );
}

const DEFAULT_TEXT_SIZE = 16;

type PMNode = {
  type?: string;
  content?: PMNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

/** First text run's fontSize / fontFamily marks (approximate — defaults if absent). */
function firstRunFont(fragment: unknown): { fontSize: number; fontFamily: string } {
  let fontSize = DEFAULT_TEXT_SIZE;
  let fontFamily = DEFAULT_FONT_FAMILY;
  if (!(fragment instanceof Y.XmlFragment)) return { fontSize, fontFamily };
  let json: PMNode;
  try {
    json = yXmlFragmentToProsemirrorJSON(fragment) as PMNode;
  } catch {
    return { fontSize, fontFamily };
  }
  const run = findFirstTextNode(json);
  for (const mark of run?.marks ?? []) {
    if (mark.type === 'fontSize' && typeof mark.attrs?.value === 'number') {
      fontSize = mark.attrs.value;
    }
    if (mark.type === 'fontFamily' && typeof mark.attrs?.value === 'string') {
      fontFamily = mark.attrs.value;
    }
  }
  return { fontSize, fontFamily };
}

function findFirstTextNode(node: PMNode): PMNode | null {
  if (node.type === 'text') return node;
  for (const child of node.content ?? []) {
    const found = findFirstTextNode(child);
    if (found) return found;
  }
  return null;
}

// --- shared helpers --------------------------------------------------------

function cornerRadiusAttr(node: BaseNode): string {
  if (!hasComponent(node, 'cornerRadius')) return '';
  const r = node.components.cornerRadius.cornerRadius;
  const value = Array.isArray(r) ? r[0] : r;
  if (!value) return '';
  return ` rx="${round(value)}" ry="${round(value)}"`;
}

function placeholderRect(x: number, y: number, width: number, height: number): string {
  return `<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${round(height)}" fill="#cccccc"/>`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function round(value: number): number {
  const r = Math.round(value * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}
