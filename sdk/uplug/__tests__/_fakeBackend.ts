import type { HostBackend } from '../src/backend';
import { type NodeId, type NodeSnapshot, nodeId } from '../src/recorder';
import { cap, type Capabilities } from '../src/capabilities';

export function fakeBackend(initial: NodeSnapshot[] = [], selection: string[] = []): {
  backend: HostBackend; committed: { label: string; ops: unknown[] }[];
} {
  const store = new Map<NodeId, NodeSnapshot>(initial.map((s) => [s.id, s]));
  const committed: { label: string; ops: unknown[] }[] = [];
  let n = 0;
  const capabilities: Capabilities = {
    host: 'glaze',
    has: (c) => c === cap('text'),
    fidelity: () => 'native',
  };
  const backend: HostBackend = {
    capabilities,
    hydrate: async (ids) => new Map(ids.filter((i) => store.has(i)).map((i) => [i, store.get(i)!])),
    selection: async () => selection.map(nodeId),
    commit: async (label, ops) => { committed.push({ label, ops }); },
    newId: () => nodeId(`fake-${n++}`),
  };
  return { backend, committed };
}
