import type { INode } from 'svgson';
import { createNode } from '../nodes/factory';
import type { BaseNode } from '../nodes/types';
import type { InheritedStyle, ResolvedStyle } from './styleResolver';
import { resolveStyle } from './styleResolver';
import { convertSolidPaint, convertSolidStroke } from './convertPaint';
import { convertPathD } from './convertPath';
import { shapeToD } from './shapeToD';
import type { SkipReportBuilder } from './skipReport';

export interface WalkContext {
  /** Accumulated SVG transform string (composed left-to-right by concatenation). */
  transform: string;
  /** Defs lookup table (filled in later tasks). */
  defs: Map<string, INode>;
  /** Skip report builder. */
  report: SkipReportBuilder;
  /** Inherited style from the parent chain. */
  inheritedStyle: InheritedStyle;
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
  const style = resolveStyle(node.attributes, ctx.inheritedStyle);

  switch (node.name) {
    case 'path': {
      const d = node.attributes.d;
      if (!d) return null;
      return [pathNodeFromD(d, transform, style)];
    }
    case 'rect':
    case 'circle':
    case 'ellipse':
    case 'line':
    case 'polyline':
    case 'polygon': {
      const d = shapeToD(node.name, node.attributes);
      if (!d) return null;
      return [pathNodeFromD(d, transform, style)];
    }
    case 'g': {
      const inheritedStyle: InheritedStyle = {
        fill: style.fill,
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        opacity: style.opacity,
        fillOpacity: style.fillOpacity,
        strokeOpacity: style.strokeOpacity,
        currentColor: style.currentColor,
      };
      const groupChildren = walk(node, { ...ctx, transform, inheritedStyle });
      const groupFrame = createNode('frame', {
        transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
        children: { clipContent: false },
        fills: { fills: [] },
      });
      (groupFrame as { _children?: BaseNode[] })._children = groupChildren;
      return [groupFrame];
    }
    case 'defs':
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
    default:
      if (node.children && node.children.length > 0) {
        return walk(node, { ...ctx, transform });
      }
      return null;
  }
}

function pathNodeFromD(d: string, transformStr: string, style: ResolvedStyle): BaseNode {
  const pathComp = convertPathD(d, transformStr, style.fillRule);
  const fill = convertSolidPaint(style.fill, style.fillOpacity * style.opacity, style.currentColor);
  const stroke = convertSolidStroke(style.stroke, style.strokeWidth, style.strokeOpacity * style.opacity, style.currentColor);
  return createNode('path', {
    transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
    path: pathComp,
    fills: { fills: fill ? [fill] : [] },
    strokes: { strokes: stroke ? [stroke] : [] },
  });
}

function composeTransform(outer: string, inner: string): string {
  if (!outer) return inner;
  if (!inner) return outer;
  return `${outer} ${inner}`;
}
