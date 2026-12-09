import type { HostBackend } from '../src/backends/HostBackend';
import {
  type CornerRadius,
  type NodeId,
  type NodeSnapshot,
  type Operation,
  nodeId,
} from '../src/frontends/universal/recorder';
import type { ReadableNodeKind } from '../src/ir/operation';
import type { Paint } from '../src/paint';
import type { Stroke } from '../src/stroke';
import { cap, type Capabilities } from '../src/capabilities';

/** The in-memory node record the fake host materializes from the op stream. */
export interface FakeNode {
  id: NodeId;
  kind: ReadableNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  name: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
  fills: Paint[];
  strokes: Stroke[];
  cornerRadius: CornerRadius;
  [extra: string]: unknown;
}

const toSnapshot = (n: FakeNode): NodeSnapshot => ({
  id: n.id,
  kind: n.kind,
  x: n.x,
  y: n.y,
  width: n.width,
  height: n.height,
  rotation: n.rotation,
  name: n.name,
  opacity: n.opacity,
  visible: n.visible,
  locked: n.locked,
});

const seed = (s: NodeSnapshot): FakeNode => ({
  ...s,
  fills: [],
  strokes: [],
  cornerRadius: 0,
});

export function fakeBackend(
  initial: NodeSnapshot[] = [],
  selection: string[] = [],
): {
  backend: HostBackend;
  committed: { label: string; ops: Operation[] }[];
  nodes: Map<NodeId, FakeNode>;
} {
  const nodes = new Map<NodeId, FakeNode>(initial.map((s) => [s.id, seed(s)]));
  const committed: { label: string; ops: Operation[] }[] = [];
  let n = 0;

  const applyOp = (op: Operation): void => {
    switch (op.kind) {
      case 'create': {
        const base: FakeNode = {
          id: op.ref,
          kind: op.nodeKind,
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          rotation: 0,
          name: '',
          opacity: 1,
          visible: true,
          locked: false,
          fills: [],
          strokes: [],
          cornerRadius: 0,
        };
        nodes.set(op.ref, Object.assign(base, op.config)); // create carries its resolved config
        break;
      }
      case 'set-scalar': {
        const nd = nodes.get(op.ref);
        if (nd) nd[op.prop] = op.value;
        break;
      }
      case 'set-fills': {
        const nd = nodes.get(op.ref);
        if (nd) nd.fills = op.value;
        break;
      }
      case 'set-strokes': {
        const nd = nodes.get(op.ref);
        if (nd) nd.strokes = op.value;
        break;
      }
      case 'set-corner': {
        const nd = nodes.get(op.ref);
        if (nd) nd.cornerRadius = op.value;
        break;
      }
      case 'remove': {
        nodes.delete(op.ref);
        break;
      }
    }
  };

  const capabilities: Capabilities = {
    host: 'crystal',
    has: (c) => c === cap('text'),
    fidelity: () => 'native',
  };
  const backend: HostBackend = {
    capabilities,
    hydrate: async (ids) =>
      new Map(
        ids
          .filter((i) => nodes.has(i))
          .map((i) => [i, toSnapshot(nodes.get(i)!)]),
      ),
    selection: async () => selection.map(nodeId),
    commit: async (label, ops) => {
      committed.push({ label, ops });
      for (const op of ops) applyOp(op);
      return [];
    },
    newId: () => nodeId(`fake-${n++}`),
  };
  return { backend, committed, nodes };
}
