/// <reference types="@figma/plugin-typings" />
import type { HostBackend } from '../backend';
import { type Capabilities, type Capability } from '../capabilities';
import { type NodeId, type NodeKind, type NodeSnapshot, type Operation, nodeId } from '../ir/operation';
import { Unavailable } from '../errors';
import { supportFor } from '../capabilities/descriptor';
import { applyOp, assertOpApplicable } from './apply';

/** The read-only scalar surface the backend reads to build a {@link NodeSnapshot}. */
interface ReadableNode {
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly name: string;
  readonly opacity: number;
  readonly visible: boolean;
  readonly locked: boolean;
}

const FIGMA_TYPE_TO_KIND: Record<string, NodeKind> = {
  RECTANGLE: 'rect',
  ELLIPSE: 'ellipse',
  FRAME: 'frame',
  TEXT: 'text',
  LINE: 'line',
};

const figmaTypeToKind = (type: string): NodeKind => {
  const kind = FIGMA_TYPE_TO_KIND[type];
  if (kind === undefined) {
    throw new Unavailable('node.hydrate', 'figma', `figma node type "${type}" is not a mappable neutral kind`);
  }
  return kind;
};

const toSnapshot = (id: NodeId, node: BaseNode): NodeSnapshot => {
  const n = node as unknown as ReadableNode;
  return {
    id,
    kind: figmaTypeToKind(n.type),
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height,
    rotation: n.rotation,
    name: n.name,
    opacity: n.opacity,
    visible: n.visible,
    locked: n.locked,
  };
};

/**
 * Figma's capability profile, derived from the ONE per-host support table in the
 * descriptor (never a parallel list). `map` → native, `emulate`/`degrade` →
 * emulated, `unavailable`/unknown → none (and `has === false`).
 */
const figmaCapabilities = (): Capabilities => {
  const support = (c: Capability) => supportFor(String(c), 'figma');
  return {
    host: 'figma',
    has: (c) => {
      const s = support(c);
      return s !== undefined && s !== 'unavailable';
    },
    fidelity: (c) => {
      const s = support(c);
      if (s === undefined || s === 'unavailable') return 'none';
      return s === 'map' ? 'native' : 'emulated';
    },
  };
};

/**
 * A {@link HostBackend} that applies the neutral operation stream to the real
 * `figma` global. `newId()` hands out per-commit temp refs the create path
 * reconciles to live nodes via the per-commit `ctx` map; `hydrate` / `selection`
 * use Figma's async node API. Everything we lack a converter for surfaces a
 * typed {@link Unavailable} — never a silent no-op (see `apply.ts`).
 */
export function createFigmaBackend(figma: PluginAPI): HostBackend {
  let tmp = 0;
  return {
    capabilities: figmaCapabilities(),

    selection: async () => figma.currentPage.selection.map((n) => nodeId(n.id)),

    hydrate: async (ids) => {
      const out = new Map<NodeId, NodeSnapshot>();
      for (const id of ids) {
        const node = await figma.getNodeByIdAsync(String(id));
        if (node) out.set(id, toSnapshot(id, node));
      }
      return out;
    },

    commit: async (_label: string, ops: Operation[]) => {
      const ctx = new Map<NodeId, SceneNode>();
      // Pre-hydrate any ref an op targets that ISN'T created in this same stream
      // (an edit against a hydrated node), so applyOp — which is sync — can
      // resolve it from ctx without an async lookup mid-apply.
      const created = new Set<NodeId>();
      for (const op of ops) if (op.kind === 'create') created.add(op.ref);
      const external = new Set<NodeId>();
      for (const op of ops) if (!created.has(op.ref)) external.add(op.ref);
      for (const id of external) {
        const node = await figma.getNodeByIdAsync(String(id));
        if (node) ctx.set(id, node as SceneNode);
      }
      // Pre-flight the WHOLE stream read-only before any figma.* mutation. A
      // stream that degrades partway (e.g. a create whose fills is a radial
      // gradient, or a non-empty stroke) throws HERE — before the first node is
      // materialized — so a rejected commit leaves no orphan on the canvas.
      for (const op of ops) assertOpApplicable(op);
      for (const op of ops) applyOp(figma, ctx, op);
    },

    newId: () => nodeId(`figma-tmp-${++tmp}`),
  };
}
