/// <reference types="@figma/plugin-typings" />
import { type CornerRadius, type NodeId, type NodeKind, type Operation } from '../ir/operation';
import type { Paint as NeutralPaint } from '../paint';
import type { Stroke } from '../stroke';
import { Unavailable } from '../errors';
import { routeSetOp } from '../create/config';
import { convertPaintToFigma } from '../convert/figma/paint';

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

// ---------------------------------------------------------------------------
// Single-source throwing checks.
//
// Each "what can this op NOT map?" decision lives in exactly ONE place below and
// is consumed by BOTH the mutating apply path (`applyOp`) and the pure,
// read-only pre-flight (`assertOpApplicable`). The two passes therefore can
// never diverge: adding a new mappable scalar / node kind / paint case updates a
// single registry (or the single converter) and both passes pick it up.
// ---------------------------------------------------------------------------

/**
 * `NodeKind` → figma factory. The Record's keys are the SOLE source of truth for
 * "which node kinds are creatable" — a new `NodeKind` in the union fails
 * compilation here until it gets a factory, and `assertKnownNodeKind` derives its
 * membership check from the same object.
 */
const NODE_FACTORIES: Record<NodeKind, (figma: PluginAPI) => SceneNode> = {
  rect: (f) => f.createRectangle(),
  ellipse: (f) => f.createEllipse(),
  frame: (f) => f.createFrame(),
  text: (f) => f.createText(),
  line: (f) => f.createLine(),
};

const assertKnownNodeKind = (kind: NodeKind): void => {
  if (!(kind in NODE_FACTORIES)) {
    throw new Unavailable('node.create', 'figma', `unknown node kind: ${JSON.stringify(kind)}`);
  }
};

const createByKind = (figma: PluginAPI, kind: NodeKind): SceneNode => {
  assertKnownNodeKind(kind);
  return NODE_FACTORIES[kind](figma);
};

type ScalarValue = number | string | boolean;
type ScalarSetter = (node: WritableNode, value: ScalarValue) => void;

/**
 * Mappable scalar prop → its writer. The Record's keys are the SOLE source of
 * truth for "which scalars have a faithful figma mapping". `scalarSetter`
 * resolves a writer or throws, so the validate pass and the apply pass share the
 * exact same allowlist and error.
 */
const SCALAR_SETTERS: Record<string, ScalarSetter> = {
  x: (n, v) => {
    n.x = v as number;
  },
  y: (n, v) => {
    n.y = v as number;
  },
  rotation: (n, v) => {
    n.rotation = v as number;
  },
  width: (n, v) => {
    n.resize(v as number, n.height);
  },
  height: (n, v) => {
    n.resize(n.width, v as number);
  },
  name: (n, v) => {
    n.name = v as string;
  },
  opacity: (n, v) => {
    n.opacity = v as number;
  },
  visible: (n, v) => {
    n.visible = v as boolean;
  },
  locked: (n, v) => {
    n.locked = v as boolean;
  },
};

/** Resolve the writer for a scalar prop, or throw the honest degrade. */
const scalarSetter = (prop: string): ScalarSetter => {
  const setter = SCALAR_SETTERS[prop];
  if (!setter) {
    // blendMode (casing map), clipContent (rename), characters (async setter) —
    // no faithful converter yet, so degrade honestly instead of writing garbage.
    throw new Unavailable('node.' + prop, 'figma', `scalar "${prop}" has no faithful figma mapping yet`);
  }
  return setter;
};

const assertScalarMappable = (prop: string): void => {
  scalarSetter(prop);
};

const applyScalar = (node: WritableNode, prop: string, value: ScalarValue): void => {
  scalarSetter(prop)(node, value);
};

/**
 * Run the paint converter on each fill and DISCARD the result — throws the same
 * typed `Unavailable` (radial gradient) / `InvalidPaintError` (bad hex) the write
 * path throws, without touching a node.
 */
const assertFillsConvertible = (paints: NeutralPaint[]): void => {
  for (const paint of paints) convertPaintToFigma(paint);
};

const applyFills = (node: WritableNode, paints: NeutralPaint[]): void => {
  // convertPaintToFigma throws a typed Unavailable for radial gradients — let it propagate.
  node.fills = paints.map(convertPaintToFigma);
};

/** Non-empty strokes have no faithful converter yet — the ONE place that decision throws. */
const assertStrokesEmpty = (strokes: Stroke[]): void => {
  if (strokes.length === 0) return; // empty = no-op
  throw new Unavailable('node.stroke', 'figma', 'stroke → figma conversion not yet mapped');
};

const applyStrokes = (strokes: Stroke[]): void => {
  assertStrokesEmpty(strokes);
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
 *
 * MUTATING: callers that need atomicity run {@link assertOpApplicable} over the
 * whole op stream FIRST so a degraded op can't leave a half-applied orphan.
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

/**
 * PURE, READ-ONLY pre-flight: throw EXACTLY what {@link applyOp} would throw for
 * this op, WITHOUT touching `figma` or the `ctx` — no `create*`, no
 * `appendChild`, no node setters, no ref resolution. Run this over the WHOLE op
 * stream before the first mutation so a stream that degrades partway (e.g. a
 * `create` whose `fills` is a radial gradient) rejects before any node is
 * materialized — no orphan left on the canvas.
 *
 * Mirrors `applyOp`'s dispatch 1:1 and shares its throwing decisions
 * (`assertKnownNodeKind` / `assertScalarMappable` / `assertFillsConvertible` /
 * `assertStrokesEmpty` / `routeSetOp`), so validate and apply can never diverge.
 * Exhaustive over the `Operation` union — the `default` `never` check fails
 * compilation if a variant is added.
 */
export function assertOpApplicable(op: Operation): void {
  switch (op.kind) {
    case 'create': {
      assertKnownNodeKind(op.nodeKind);
      for (const [field, value] of Object.entries(op.config)) {
        if (value === undefined) continue;
        assertOpApplicable(routeSetOp(field, op.ref, value));
      }
      return;
    }
    case 'set-scalar':
      assertScalarMappable(op.prop);
      return;
    case 'set-fills':
      assertFillsConvertible(op.value);
      return;
    case 'set-strokes':
      assertStrokesEmpty(op.value);
      return;
    case 'set-corner':
      return; // applyCorner never throws — corner radius is always mappable
    case 'remove':
      return; // ref resolution is a runtime ctx concern, not a degrade — never throws here
    default: {
      const _never: never = op;
      throw new Unavailable('node.validate', 'figma', `unhandled operation: ${JSON.stringify(_never)}`);
    }
  }
}
