import { uniformValue } from '@repo/shared';
import type { INode } from 'svgson';
import { createNode } from '../nodes/factory';
import type { BaseNode, PathComponent } from '../nodes/types';
import { computeSubPathsBounds } from '../paths/geometry';
import type { InheritedStyle, ResolvedStyle } from './styleResolver';
import { resolveStyle, toInheritedStyle } from './styleResolver';
import { resolvePaintValue } from './convertPaint';
import type { SubPath } from '../nodes/types';
import { convertPathD } from './convertPath';
import svgpath from 'svgpath';
import { shapeToD } from './shapeToD';
import type { SkipReportBuilder } from './skipReport';
import type { LayerBudget } from './layerBudget';
import { convertImageElement } from './convertImage';
import { convertTextElement } from './convertText';
import { type Effect, type Fill, type Stroke } from '@repo/paint';
import { parseFilter } from './convertFilter';
import { applyClipPath } from './applyClipPath';
import { localizePath } from './localizePath';
import type { StyleRule } from './styleSheet';
import { matchDeclarations, classesOf } from './styleSheet';
import { parseUrlRef } from './parseUrlRef';

export interface WalkContext {
  /** Accumulated SVG transform string (composed left-to-right by concatenation). */
  transform: string;
  /** Element-id → element lookup; backs `<use>` and `url(#id)` paint / filter / clip-path refs. */
  defs: Map<string, INode>;
  /** Skip report builder. */
  report: SkipReportBuilder;
  /** Counts every node emitted, and stops the walk past the caller's limit. */
  budget: LayerBudget;
  /** Inherited style from the parent chain. */
  inheritedStyle: InheritedStyle;
  /** Set of ids currently being resolved via <use>: guards against circular references. */
  resolvingRefs: Set<string>;
  /** Parsed `<style>` rules from the document. Empty when no `<style>` is present. */
  stylesheet: readonly StyleRule[];
}

/**
 * Walk an svgson AST node and emit child `BaseNode`s. Returns an array of
 * children to attach transiently to the caller's parent frame via `_children`.
 *
 * `_children` is a private, transient field: it exists only between `parseSvg`
 * and the insertion step (web/renderer), which walks `_children` recursively
 * and calls `graph.addNode(child, parentId)` per node. It is never stored in
 * the persisted scene graph.
 */
export function walk(node: INode, ctx: WalkContext): BaseNode[] {
  const out: BaseNode[] = [];
  for (const child of node.children ?? []) {
    const emitted = walkOne(child, ctx);
    if (emitted) out.push(...emitted);
  }
  return out;
}

/** One node emitted, counted against the caller's limit. */
function layer(node: BaseNode, ctx: WalkContext): BaseNode[] {
  ctx.budget.layer();
  return [node];
}

function walkOne(node: INode, ctx: WalkContext): BaseNode[] | null {
  const elTransform = node.attributes.transform ?? '';
  const transform = composeTransform(ctx.transform, elTransform);
  const matched =
    ctx.stylesheet.length === 0
      ? {}
      : matchDeclarations(ctx.stylesheet, {
          name: node.name,
          id: node.attributes.id,
          classes: classesOf(node.attributes.class),
        });
  const style = resolveStyle(node.attributes, ctx.inheritedStyle, matched);

  switch (node.name) {
    case 'path': {
      const d = node.attributes.d;
      if (!d) return null;
      const effects = resolveElementFilter(node, ctx);
      return layer(
        pathNodeFromD(d, transform, style, ctx.defs, effects, node, ctx),
        ctx,
      );
    }
    case 'rect':
    case 'circle':
    case 'ellipse':
    case 'line':
    case 'polyline':
    case 'polygon': {
      const d = shapeToD(node.name, node.attributes);
      if (!d) return null;
      const effects = resolveElementFilter(node, ctx);
      return layer(
        pathNodeFromD(d, transform, style, ctx.defs, effects, node, ctx),
        ctx,
      );
    }
    case 'g': {
      const groupChildren = walk(node, {
        ...ctx,
        transform,
        inheritedStyle: toInheritedStyle(style),
      });
      // SVG <g> is a pure grouping primitive: a transform + children container
      // with no box of its own (no fill, no stroke, no clip). The engine's
      // 'group' node is the faithful mapping: its defaults definition seeds
      // the container discriminator (`children.clipContent: false`) plus the
      // group-owned subtree-effects bag. It deliberately has no fills, strokes,
      // or corner radius, so paint-box gates skip it. No frame-only semantics
      // are grafted on.
      //
      // Transform stays {0,0,0,0} here: `parseSvg` runs a post-pass
      // (`relocalizeFrame`) that computes the tight bbox bottom-up (a group
      // auto-fits to its children). Localizing here would freeze the group's
      // bbox before any late-resolved descendant learns its real size.
      const group = createNode('group', {
        transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
      });
      (group as { _children?: BaseNode[] })._children = groupChildren;
      return layer(group, ctx);
    }
    case 'use': {
      const hrefRaw =
        node.attributes.href ?? node.attributes['xlink:href'] ?? '';
      const id = hrefRaw.replace(/^#/, '');
      if (ctx.resolvingRefs.has(id)) {
        ctx.report.add('use-broken-ref', id);
        return null;
      }
      const target = ctx.defs.get(id);
      if (!target) {
        ctx.report.add('use-broken-ref', id);
        return null;
      }
      // Use's x/y are equivalent to an additional translate after the existing transform.
      const useXY =
        node.attributes.x !== undefined || node.attributes.y !== undefined
          ? `translate(${node.attributes.x ?? 0} ${node.attributes.y ?? 0})`
          : '';
      const useTransform = composeTransform(transform, useXY);
      const newResolving = new Set(ctx.resolvingRefs);
      newResolving.add(id);
      // Re-walk the target with the use's combined transform.
      const inlined = walkOne(target, {
        ...ctx,
        transform: useTransform,
        resolvingRefs: newResolving,
      });
      if (!inlined?.length) ctx.budget.emptyUse();
      return inlined;
    }
    case 'image': {
      const img = convertImageElement(node);
      return img ? layer(img, ctx) : null;
    }
    // Consumed earlier: collectDefs / collectStylesheet read these before walking.
    case 'defs':
    case 'style':
      return null;
    // SVG-spec metadata: informational only, never renders.
    case 'title':
    case 'desc':
    case 'metadata':
      return null;
    case 'mask':
    case 'pattern':
    case 'marker':
      ctx.report.add(node.name);
      return null;
    case 'animate':
    case 'animateTransform':
    case 'animateMotion':
      ctx.report.add('animate');
      return null;
    case 'text': {
      // SVG `<text>` → a native (ProseMirror / Y.XmlFragment) engine text node.
      // `style` already carries the resolved font/fill/anchor for this element;
      // the converter handles per-<tspan> run overrides + baseline placement.
      const textNode = convertTextElement(
        node,
        transform,
        style,
        ctx.report,
        ctx.defs,
      );
      return textNode ? layer(textNode, ctx) : null;
    }
    default:
      if (node.children && node.children.length > 0) {
        return walk(node, { ...ctx, transform });
      }
      return null;
  }
}

function resolveElementFilter(node: INode, ctx: WalkContext): Effect[] {
  const id = parseUrlRef(node.attributes.filter);
  if (!id) return [];
  const def = ctx.defs.get(id);
  if (!def || def.name !== 'filter') return [];
  return parseFilter(def, ctx.report);
}

function bboxOfSubPaths(subPaths: SubPath[]): {
  width: number;
  height: number;
} {
  const { minX, minY, maxX, maxY } = computeSubPathsBounds(subPaths);
  // Empty subpath list: degenerate but valid (e.g. <path d=""/>).
  if (!Number.isFinite(minX)) return { width: 0, height: 0 };
  return { width: maxX - minX, height: maxY - minY };
}

function applyClipPathIfPresent(
  pathComp: PathComponent,
  node: INode,
  ctx: WalkContext,
  accumulatedTransform: string,
): PathComponent {
  const id = parseUrlRef(node.attributes['clip-path']);
  if (!id) return pathComp;
  const clipDef = ctx.defs.get(id);
  if (!clipDef || clipDef.name !== 'clipPath') return pathComp;
  return applyClipPath(pathComp, clipDef, accumulatedTransform);
}

/** Resolve `style.fill` → engine `Fill[]` (empty when `none` / unresolved url). */
function resolveFills(
  style: ResolvedStyle,
  defs: Map<string, INode>,
  elementBox: { width: number; height: number },
): Fill[] {
  const paint = resolvePaintValue(
    style.fill,
    style.fillOpacity * style.opacity,
    style.currentColor,
    defs,
    elementBox,
  );
  return paint
    ? [{ paint, opacity: 1, visible: true, blendMode: 'normal' }]
    : [];
}

/** Resolve `style.stroke` → engine `Stroke[]` (empty when `none` / unresolved url). */
function resolveStrokes(
  style: ResolvedStyle,
  defs: Map<string, INode>,
  elementBox: { width: number; height: number },
  drawingScale: number,
): Stroke[] {
  const paint = resolvePaintValue(
    style.stroke,
    style.strokeOpacity * style.opacity,
    style.currentColor,
    defs,
    elementBox,
  );
  return paint
    ? [
        {
          paint,
          weight: uniformValue(style.strokeWidth * drawingScale),
          opacity: 1,
          position: 'center',
          visible: true,
          blendMode: 'normal',
        },
      ]
    : [];
}

function pathNodeFromD(
  d: string,
  transformStr: string,
  style: ResolvedStyle,
  defs: Map<string, INode>,
  effects: Effect[],
  node: INode,
  ctx: WalkContext,
): BaseNode {
  // Phases (top-down):
  //   1. parse `d` → PathComponent with absolute, cubic-only segments
  //   2. bake clipPath into geometry (destructive, lossy for open subpaths)
  //   3. compute element bbox: only needed for objectBoundingBox gradients
  //   4. localise vertices so the path node has a meaningful transform AABB
  //   5. assemble the engine node with fills / strokes / effects
  let pathComp = convertPathD(d, transformStr, style.fillRule);
  pathComp = applyClipPathIfPresent(pathComp, node, ctx, transformStr);
  const elementBox = bboxOfSubPaths(pathComp.subPaths);
  const { pathComp: localized, transform } = localizePath(pathComp);

  return createNode('path', {
    transform,
    path: localized,
    fills: { fills: resolveFills(style, defs, elementBox) },
    strokes: {
      strokes: resolveStrokes(
        style,
        defs,
        elementBox,
        style.nonScalingStroke ? 1 : transformLinearScale(transformStr),
      ),
    },
    ...(effects.length > 0 ? { effects: { effects } } : {}),
  });
}

/**
 * How much the transform scales a length: the square root of its area factor.
 * `stroke-width` is in the element's user units, so the stroke is drawn
 * scaled by the same transform the geometry is baked through (the viewBox
 * mapping included). Under a non-uniform scale SVG draws an anisotropic pen,
 * which a uniform weight cannot express; the geometric mean is the width
 * that keeps the stroke's painted area.
 */
function transformLinearScale(transformStr: string): number {
  if (!transformStr) return 1;
  const points: [number, number][] = [];
  svgpath('M0 0L1 0L0 1')
    .transform(transformStr)
    .abs()
    .iterate((segment) => {
      points.push([Number(segment[1]), Number(segment[2])]);
    });
  const [origin, xAxis, yAxis] = points;
  if (!origin || !xAxis || !yAxis) return 1;
  const ux = xAxis[0] - origin[0];
  const uy = xAxis[1] - origin[1];
  const vx = yAxis[0] - origin[0];
  const vy = yAxis[1] - origin[1];
  const scale = Math.sqrt(Math.abs(ux * vy - uy * vx));
  return Number.isFinite(scale) ? scale : 1;
}

function composeTransform(outer: string, inner: string): string {
  if (!outer) return inner;
  if (!inner) return outer;
  return `${outer} ${inner}`;
}
