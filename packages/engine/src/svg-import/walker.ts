import type { INode } from 'svgson';
import { createNode } from '../nodes/factory';
import type { BaseNode, PathComponent } from '../nodes/types';
import type { InheritedStyle, ResolvedStyle } from './styleResolver';
import { resolveStyle, toInheritedStyle } from './styleResolver';
import { resolvePaintValue } from './convertPaint';
import type { SubPath } from '../nodes/types';
import { convertPathD } from './convertPath';
import { shapeToD } from './shapeToD';
import type { SkipReportBuilder } from './skipReport';
import { convertImageElement } from './convertImage';
import type { Effect } from '@repo/paint';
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
  /** Inherited style from the parent chain. */
  inheritedStyle: InheritedStyle;
  /** Deferred <text> elements to be resolved after walking. */
  textPlaceholders: TextPlaceholder[];
  /** Set of ids currently being resolved via <use> — guards against circular references. */
  resolvingRefs: Set<string>;
  /** Parsed `<style>` rules from the document. Empty when no `<style>` is present. */
  stylesheet: readonly StyleRule[];
}

export interface TextPlaceholder {
  placeholder: BaseNode;
  textNode: INode;
  transform: string;
  style: ResolvedStyle;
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

function walkOne(node: INode, ctx: WalkContext): BaseNode[] | null {
  const elTransform = node.attributes.transform ?? '';
  const transform = composeTransform(ctx.transform, elTransform);
  const matched = ctx.stylesheet.length === 0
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
      return [pathNodeFromD(d, transform, style, ctx.defs, effects, node, ctx)];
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
      return [pathNodeFromD(d, transform, style, ctx.defs, effects, node, ctx)];
    }
    case 'g': {
      const groupChildren = walk(node, { ...ctx, transform, inheritedStyle: toInheritedStyle(style) });
      // TODO(svg-import): once the engine gains a 'group' node type, emit
      // `createNode('group', ...)` here instead of a frame. SVG <g> is
      // semantically a pure grouping primitive (no fill, no clip) — using
      // a frame is the closest current substitute but adds frame-only
      // semantics (clipContent, layout) that <g> never implied.
      //
      // Transform stays {0,0,0,0} here — `parseSvg` runs a post-pass
      // (`relocalizeFrame`) after the async <text> resolution step that
      // computes the tight bbox bottom-up. Localizing here would freeze
      // the group's bbox before text placeholders learn their real size.
      const groupFrame = createNode('frame', {
        transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
        children: { clipContent: false },
        fills: { fills: [] },
      });
      (groupFrame as { _children?: BaseNode[] })._children = groupChildren;
      return [groupFrame];
    }
    case 'use': {
      const hrefRaw = node.attributes.href ?? node.attributes['xlink:href'] ?? '';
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
      const useXY = node.attributes.x !== undefined || node.attributes.y !== undefined
        ? `translate(${node.attributes.x ?? 0} ${node.attributes.y ?? 0})`
        : '';
      const useTransform = composeTransform(transform, useXY);
      const newResolving = new Set(ctx.resolvingRefs);
      newResolving.add(id);
      // Re-walk the target with the use's combined transform.
      const inlined = walkOne(target, { ...ctx, transform: useTransform, resolvingRefs: newResolving });
      return inlined;
    }
    case 'image': {
      const img = convertImageElement(node);
      return img ? [img] : null;
    }
    case 'defs':
    case 'style':
      return null;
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
      // TODO(svg-import/text-node): emit `createNode('text', { text: { content,
      // fontFamily: style.fontFamily, fontSize: style.fontSize, textAnchor:
      // style.textAnchor, ... } })` here instead of an outlined-paths placeholder.
      //
      // Blocked on:
      //   1. Renderer `TextShape` consuming `TextComponent` natively (PixiJS
      //      Text / BitmapText with a font registry).
      //   2. Async font registry — `has(family)` / `load(family)` against
      //      Google Fonts (or another source); renderer falls back to Inter
      //      while a missing family loads, mirroring Figma's behaviour.
      //
      // Once both land, the body becomes a synchronous mapping from <text>
      // attrs to a `text` node — `convertText.ts`, opentype.js, the deferred
      // textPlaceholders pass in `parseSvg`, and `WalkContext.textPlaceholders`
      // all go away. `style.fontFamily` is already parsed (quotes stripped,
      // primary family picked) by `parseFontFamily` so no extra work here.
      const placeholder = createNode('frame', {
        transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
        children: { clipContent: false },
        fills: { fills: [] },
      });
      (placeholder as { _children?: BaseNode[] })._children = [];
      ctx.textPlaceholders.push({ placeholder, textNode: node, transform, style });
      return [placeholder];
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

function bboxOfSubPaths(subPaths: SubPath[]): { width: number; height: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sp of subPaths) {
    for (const v of sp.vertices) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }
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

function pathNodeFromD(d: string, transformStr: string, style: ResolvedStyle, defs: Map<string, INode>, effects: Effect[], node: INode, ctx: WalkContext): BaseNode {
  let pathComp = convertPathD(d, transformStr, style.fillRule);
  pathComp = applyClipPathIfPresent(pathComp, node, ctx, transformStr);
  const elementBox = bboxOfSubPaths(pathComp.subPaths);

  const fillPaint = resolvePaintValue(style.fill, style.fillOpacity * style.opacity, style.currentColor, defs, elementBox);
  const strokePaint = resolvePaintValue(style.stroke, style.strokeOpacity * style.opacity, style.currentColor, defs, elementBox);

  // Localize vertex coords so the path node's transform AABB encloses its
  // actual geometry — selection / hover / hit-testing all read from
  // transform.x/y/width/height.
  const { pathComp: localized, transform } = localizePath(pathComp);

  return createNode('path', {
    transform,
    path: localized,
    fills: { fills: fillPaint ? [{ paint: fillPaint, opacity: 1, visible: true, blendMode: 'normal' }] : [] },
    strokes: { strokes: strokePaint ? [{ paint: strokePaint, width: style.strokeWidth, opacity: 1, position: 'center', visible: true, blendMode: 'normal' }] : [] },
    ...(effects.length > 0 ? { effects: { effects } } : {}),
  });
}

function composeTransform(outer: string, inner: string): string {
  if (!outer) return inner;
  if (!inner) return outer;
  return `${outer} ${inner}`;
}
