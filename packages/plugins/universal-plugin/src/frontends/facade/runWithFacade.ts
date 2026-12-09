import { createRecorder, type Tx } from '../universal/recorder';
import type { NodeId, NodeSnapshot, Operation } from '../../ir/operation';
import type { RichNodeSnapshot } from '../../ir/read';
import type { EventsHub } from '../runtime/events';
import type { PluginExport } from '../session/types';
import {
  type DegradeSink,
  type DegradeWarning,
  emitDegrades,
} from '../../degrade';

/**
 * The narrow slice of a host backend a facade run needs: read the current
 * selection, hydrate the readable snapshots, mint fresh ids, and land the drained
 * op stream as one labeled commit. Mirrors `runEdit`'s `MinimalBackend`.
 */
interface MinimalBackend {
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  commit(label: string, ops: Operation[]): Promise<DegradeWarning[]>;
  newId(): NodeId;
}

/**
 * The RICH read port a reading backend adds on top of {@link MinimalBackend} — the
 * `HostBackend` a reading adapter (crystal) produces satisfies this structurally
 * (R1). The rich harness pre-loads a synchronous {@link RichReadView} off it so a
 * façade's sync getters (`node.strokes`, `node.children`, `getNodeById`) read REAL
 * values without the plugin awaiting.
 */
export interface RichReadPort {
  getNodeRich(id: NodeId): Promise<RichNodeSnapshot | null>;
  findAll(
    filter?: (n: RichNodeSnapshot) => boolean,
  ): Promise<RichNodeSnapshot[]>;
  getSelectionRich(): Promise<RichNodeSnapshot[]>;
  getPageRoot(): Promise<RichNodeSnapshot | null>;
}

export type RichReadBackend = MinimalBackend & RichReadPort;

/** One coherent host read captured for a complete plugin action. */
export interface ActionReadSnapshot {
  selectionIds: readonly NodeId[];
  all: readonly RichNodeSnapshot[];
  selection: readonly RichNodeSnapshot[];
  root: RichNodeSnapshot | null;
}

/** Backends with a snapshot-capable host can avoid independent tree reloads. */
export type SnapshotRichReadBackend = RichReadBackend & {
  readActionSnapshot?(): Promise<ActionReadSnapshot>;
  /**
   * Optional cancellation-aware atomic commit used by long-lived sessions.
   * Implementations must reject while still inside their transaction so an
   * abort rolls back host mutations rather than merely reporting one afterward.
   */
  commitAction?(
    label: string,
    ops: Operation[],
    signal: AbortSignal,
  ): Promise<DegradeWarning[]>;
};

/**
 * A synchronous view over the pre-loaded rich reads — the façade's read source.
 * `getNode` is an id lookup over the loaded tree + selection; `findAll` filters the
 * loaded tree; `selection` is the rich selection in order.
 */
export interface RichReadView {
  getNode(id: NodeId): RichNodeSnapshot | undefined;
  findAll(filter?: (n: RichNodeSnapshot) => boolean): RichNodeSnapshot[];
  getPageRoot(): RichNodeSnapshot | null;
  readonly selection: readonly RichNodeSnapshot[];
}

/** What `buildFacade` receives — the recorder tx, the scalar read-model, and (rich runs only) the rich view. */
export interface FacadeContext {
  tx: Tx;
  hydrated: ReadonlyMap<NodeId, NodeSnapshot>;
  selectionIds: readonly NodeId[];
  /** Present only on a rich run ({@link runWithFacadeRich}); absent on the one-shot sync path. */
  rich?: RichReadView;
  /**
   * Present only on a long-lived run (the R3 session, and R2 façade tests) — the
   * neutral events hub the façade's `on` / `off` / `once` bind to. Absent on the
   * one-shot sync path, so `figma.on(...)` / `penpot.on(...)` fall through to the
   * strict proxy and throw `Unimplemented` (a one-shot run has no event source).
   */
  events?: EventsHub;
  /**
   * Present only on a long-lived SESSION run — the host-injected EXPORT capability
   * the façade threads onto every node proxy (`node.exportAsync` / `shape.export`).
   * Absent on the one-shot sync path, so a node's `exportAsync` falls through to the
   * strict proxy and throws `Unimplemented` (a one-shot run has no export bridge).
   */
  export?: PluginExport;
}

const isThenable = (v: unknown): v is Promise<unknown> =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { then?: unknown }).then === 'function';

/**
 * The shared inbound harness every host facade (figma, penpot, …) runs on.
 * Mirrors `runEdit` exactly — `selection()` → `hydrate()` → `createRecorder()` →
 * run the plugin SYNC (a thenable return is rejected) → `revoke()` in `finally`
 * → `commit(label, drain())` — but exposes a host-shaped `facade` (built from the
 * recorder tx + read-model) instead of the raw `tx`.
 */
export async function runWithFacade<F, R>(
  backend: MinimalBackend,
  label: string,
  buildFacade: (ctx: FacadeContext) => F,
  pluginFn: (facade: F) => R,
  onDegrade?: DegradeSink,
): Promise<R> {
  const selectionIds = await backend.selection();
  const hydrated = await backend.hydrate(selectionIds);
  const rec = createRecorder(hydrated, selectionIds, backend.newId);
  const facade = buildFacade({ tx: rec.tx, hydrated, selectionIds });
  let result: R;
  try {
    result = pluginFn(facade);
    if (isThenable(result)) {
      throw new Error(
        'plugin must be synchronous — no `await` inside; do async work outside the plugin run',
      );
    }
  } finally {
    rec.revoke();
  }
  emitDegrades(await backend.commit(label, rec.drain()), onDegrade);
  return result;
}

/**
 * A rich snapshot's scalar projection — the recorder hydrates writes off these.
 * Exported so the R3 session's per-action harness (`session/action.ts`) reuses
 * the SAME projection the one-shot rich path uses (no parallel copy).
 */
export const toScalarSnapshot = (r: RichNodeSnapshot): NodeSnapshot => ({
  id: r.id,
  kind: r.kind,
  x: r.x,
  y: r.y,
  width: r.width,
  height: r.height,
  rotation: r.rotation,
  name: r.name,
  opacity: r.opacity,
  visible: r.visible,
  locked: r.locked,
});

/**
 * Pre-load the whole page tree + selection + root into a synchronous
 * {@link RichReadView}. An unmappable host paint / stroke / effect surfaces HERE as
 * a typed `Unavailable` rejection (the never-silent read degrade) — before any
 * façade getter is reached.
 */
export function richViewFromSnapshot(
  snapshot: Pick<ActionReadSnapshot, 'all' | 'selection' | 'root'>,
): RichReadView {
  const { all, selection, root } = snapshot;
  const byId = new Map<NodeId, RichNodeSnapshot>();
  for (const n of all) byId.set(n.id, n);
  for (const n of selection) byId.set(n.id, n); // selection is the fresher read — it wins
  if (root) byId.set(root.id, root);
  return {
    getNode: (id) => byId.get(id),
    findAll: (filter) => (filter ? all.filter(filter) : [...all]),
    getPageRoot: () => root,
    selection,
  };
}

export async function loadRichView(
  backend: SnapshotRichReadBackend,
): Promise<RichReadView> {
  const captured = await backend.readActionSnapshot?.();
  if (captured) return richViewFromSnapshot(captured);
  const [all, selection, root] = await Promise.all([
    backend.findAll(),
    backend.getSelectionRich(),
    backend.getPageRoot(),
  ]);
  return richViewFromSnapshot({ all, selection, root });
}

/**
 * The RICH counterpart of {@link runWithFacade}: it additionally pre-loads a
 * {@link RichReadView} so the façade's read getters (`node.strokes`, `.effects`,
 * `.children`, `getNodeById`, `findAll`) reflect REAL existing-node values, and it
 * ALLOWS an async plugin (a reading plugin may `await`). The recorder is hydrated
 * off the rich tree so a plugin can still stage writes on any known node. The
 * one-shot sync `runWithFacade` is untouched — this is a separate entry point.
 */
export async function runWithFacadeRich<F, R>(
  backend: SnapshotRichReadBackend,
  label: string,
  buildFacade: (ctx: FacadeContext) => F,
  pluginFn: (facade: F) => R | Promise<R>,
  onDegrade?: DegradeSink,
): Promise<R> {
  const captured = await backend.readActionSnapshot?.();
  const selectionIds = captured?.selectionIds ?? (await backend.selection());
  const rich = captured
    ? richViewFromSnapshot(captured)
    : await loadRichView(backend);
  const hydrated = new Map<NodeId, NodeSnapshot>();
  for (const n of rich.findAll()) hydrated.set(n.id, toScalarSnapshot(n));
  for (const n of rich.selection) hydrated.set(n.id, toScalarSnapshot(n));
  const rec = createRecorder(hydrated, selectionIds, backend.newId);
  const facade = buildFacade({ tx: rec.tx, hydrated, selectionIds, rich });
  let result: R;
  try {
    result = await pluginFn(facade);
  } finally {
    rec.revoke();
  }
  emitDegrades(await backend.commit(label, rec.drain()), onDegrade);
  return result;
}
