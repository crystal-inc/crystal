import type { INode } from 'svgson';
import { createNode } from '../nodes/factory';
import type { BaseNode } from '../nodes/types';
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

  switch (node.name) {
    case 'path': {
      const d = node.attributes.d;
      if (!d) return null;
      return [pathNodeFromD(d, transform)];
    }
    case 'rect':
    case 'circle':
    case 'ellipse':
    case 'line':
    case 'polyline':
    case 'polygon': {
      const d = shapeToD(node.name, node.attributes);
      if (!d) return null;
      return [pathNodeFromD(d, transform)];
    }
    case 'g': {
      const groupChildren = walk(node, { ...ctx, transform });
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

function pathNodeFromD(d: string, transformStr: string): BaseNode {
  const pathComp = convertPathD(d, transformStr);
  return createNode('path', {
    transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
    path: pathComp,
    fills: { fills: [] },
    strokes: { strokes: [] },
  });
}

function composeTransform(outer: string, inner: string): string {
  if (!outer) return inner;
  if (!inner) return outer;
  return `${outer} ${inner}`;
}
