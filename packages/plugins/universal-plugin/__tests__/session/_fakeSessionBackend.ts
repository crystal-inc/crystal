import { nodeId, type NodeId, type Operation } from '../../src/ir/operation';
import type { RichNodeSnapshot } from '../../src/ir/read';
import type { RichReadBackend } from '../../src/frontends/facade/runWithFacade';
import type { SessionBackend } from '../../src/frontends/session/types';
import { unimplementedRuntimePorts } from '../../src/frontends/session/stubs';
import { makeFakeEvents } from '../frontends/runtime/_fakeEvents';

/** Flush pending microtasks + one macrotask (the events hub's batch-flush + a pump turn). */
export const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Poll `pred` across macrotasks until it holds (or `tries` elapse) — for the fire-and-forget event → action → commit chain. */
export async function settle(pred: () => boolean, tries = 50): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await tick();
  }
}

/** Build a neutral rich snapshot with sensible defaults for the fields a test doesn't set. */
export function rich(
  partial: Omit<Partial<RichNodeSnapshot>, 'id'> & { id: string },
): RichNodeSnapshot {
  return {
    kind: 'rect',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    rotation: 0,
    name: '',
    opacity: 1,
    visible: true,
    locked: false,
    fills: [],
    strokes: [],
    cornerRadius: 0,
    effects: [],
    blendMode: 'normal',
    parentId: null,
    childrenIds: [],
    ...partial,
    id: nodeId(partial.id),
  };
}

export interface FakeSessionBackend {
  backend: SessionBackend;
  committed: { label: string; ops: Operation[] }[];
  events: ReturnType<typeof makeFakeEvents>;
  setSelection(ids: string[]): void;
}

/**
 * A full {@link SessionBackend} fake for the R3 session tests: rich reads over a
 * seeded node map, a commit recorder, a push-driven `WorkspaceEventsLike` (via
 * `makeFakeEvents`), and never-silent R5 port stubs (`unimplementedRuntimePorts`).
 * Also satisfies `RichReadBackend`, so the `runAction` tests reuse it directly.
 */
export function makeFakeSessionBackend(
  opts: { nodes?: RichNodeSnapshot[]; selection?: string[] } = {},
): FakeSessionBackend {
  const byId = new Map<string, RichNodeSnapshot>(
    (opts.nodes ?? []).map((n) => [String(n.id), n]),
  );
  let selection = opts.selection ?? [];
  const committed: { label: string; ops: Operation[] }[] = [];
  const events = makeFakeEvents();
  let counter = 0;

  const richBackend: RichReadBackend = {
    hydrate: async () => new Map(),
    selection: async (): Promise<readonly NodeId[]> => selection.map(nodeId),
    commit: async (label, ops) => {
      committed.push({ label, ops });
      return [];
    },
    newId: () => nodeId(`t${++counter}`),
    getNodeRich: async (id) => byId.get(String(id)) ?? null,
    findAll: async (filter) => {
      const all = [...byId.values()];
      return filter ? all.filter(filter) : all;
    },
    getSelectionRich: async () =>
      selection.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
    getPageRoot: async () => null,
  };

  const backend: SessionBackend = {
    ...richBackend,
    events: events.events,
    ...unimplementedRuntimePorts('figma'),
  };

  return {
    backend,
    committed,
    events,
    setSelection: (ids) => {
      selection = ids;
    },
  };
}
