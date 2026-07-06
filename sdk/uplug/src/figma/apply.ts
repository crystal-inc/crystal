/// <reference types="@figma/plugin-typings" />
import { type CornerRadius, type NodeId, type NodeKind, type Operation } from '../operation';
import type { Paint as NeutralPaint } from '../paint';
import type { Stroke } from '../stroke';
import { Unavailable } from '../errors';
import { routeSetOp } from '../create/config';
import { convertPaintToFigma } from './convert/paint';

/**
 * The narrow set of props the backend writes on a scene node. The figma
 * `SceneNode` union is much wider (Slice / Section / Sticky have no `resize` /
 * `fills` / corner props), but every node this backend *creates* — rect /
 * ellipse / frame / text / line — carries all of them, so the cast is sound at
 * runtime. Localized here so the mutation sites stay honestly typed.
 */
interface WritableNode {
  x: number;
  y: number;
  rotation: number;
  name: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
  readonly width: number;
  readonly height: number;
  resize(width: number, height: number): void;
  fills: Paint[];
  cornerRadius: number;
  topLeftRadius: number;
  topRightRadius: number;
  bottomRightRadius: number;
  bottomLeftRadius: number;
  remove(): void;
}

const writable = (node: SceneNode): WritableNode => node as unknown as WritableNode;

const resolve = (ctx: Map<NodeId, SceneNode>, ref: NodeId): WritableNode => {
  const node = ctx.get(ref);
  if (!node) {
    throw new Unavailable('node.resolve', 'figma', `node "${String(ref)}" is not in this commit's context`);
  }
  return writable(node);
};

const createByKind = (figma: PluginAPI, kind: NodeKind): SceneNode => {
  switch (kind) {
    case 'rect':
      return figma.createRectangle();
    case 'ellipse':
      return figma.createEllipse();
    case 'frame':
      return figma.createFrame();
    case 'text':
      return figma.createText();
    case 'line':
      return figma.createLine();
    default: {
      const _never: never = kind;
      throw new Unavailable('node.create', 'figma', `unknown node kind: ${JSON.stringify(_never)}`);
    }
  }
};

const applyScalar = (node: WritableNode, prop: string, value: number | string | boolean): void => {
  switch (prop) {
    case 'x':
      node.x = value as number;
      return;
    case 'y':
      node.y = value as number;
      return;
    case 'rotation':
      node.rotation = value as number;
      return;
    case 'width':
      node.resize(value as number, node.height);
      return;
    case 'height':
      node.resize(node.width, value as number);
      return;
    case 'name':
      node.name = value as string;
      return;
    case 'opacity':
      node.opacity = value as number;
      return;
    case 'visible':
      node.visible = value as boolean;
      return;
    case 'locked':
      node.locked = value as boolean;
      return;
    default:
      // blendMode (casing map), clipContent (rename), characters (async setter) —
      // no faithful converter yet, so degrade honestly instead of writing garbage.
      throw new Unavailable('node.' + prop, 'figma', `scalar "${prop}" has no faithful figma mapping yet`);
  }
};

const applyFills = (node: WritableNode, paints: NeutralPaint[]): void => {
  // convertPaintToFigma throws a typed Unavailable for radial gradients — let it propagate.
  node.fills = paints.map(convertPaintToFigma);
};

const applyStrokes = (strokes: Stroke[]): void => {
  if (strokes.length === 0) return; // empty = no-op
  throw new Unavailable('node.stroke', 'figma', 'stroke → figma conversion not yet mapped');
};

const applyCorner = (node: WritableNode, value: CornerRadius): void => {
  if (typeof value === 'number') {
    node.cornerRadius = value;
    return;
  }
  const [tl, tr, br, bl] = value; // [topLeft, topRight, bottomRight, bottomLeft]
  node.topLeftRadius = tl;
  node.topRightRadius = tr;
  node.bottomRightRadius = br;
  node.bottomLeftRadius = bl;
};

/**
 * Apply ONE neutral {@link Operation} to the real `figma` global, mutating the
 * `ctx` map of refs → live nodes created earlier in this same commit (or
 * hydrated by the backend before applying). Exhaustive over the `Operation`
 * union — the `default` `never` check fails compilation if a variant is added.
 *
 * A `create` op materializes the node, parents it, records it, then applies its
 * resolved config's mappable fields by routing each field through the SAME
 * descriptor SSOT (`routeSetOp`) the set handlers use — no parallel mapping.
 */
export function applyOp(figma: PluginAPI, ctx: Map<NodeId, SceneNode>, op: Operation): void {
  switch (op.kind) {
    case 'create': {
      const node = createByKind(figma, op.nodeKind);
      figma.currentPage.appendChild(node);
      ctx.set(op.ref, node);
      for (const [field, value] of Object.entries(op.config)) {
        if (value === undefined) continue;
        applyOp(figma, ctx, routeSetOp(field, op.ref, value));
      }
      return;
    }
    case 'set-scalar':
      applyScalar(resolve(ctx, op.ref), op.prop, op.value);
      return;
    case 'set-fills':
      applyFills(resolve(ctx, op.ref), op.value);
      return;
    case 'set-strokes':
      applyStrokes(op.value);
      return;
    case 'set-corner':
      applyCorner(resolve(ctx, op.ref), op.value);
      return;
    case 'remove': {
      resolve(ctx, op.ref).remove();
      ctx.delete(op.ref);
      return;
    }
    default: {
      const _never: never = op;
      throw new Unavailable('node.apply', 'figma', `unhandled operation: ${JSON.stringify(_never)}`);
    }
  }
}
