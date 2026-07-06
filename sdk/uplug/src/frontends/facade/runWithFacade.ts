import { createRecorder, type Tx } from '../universal/recorder';
import type { NodeId, NodeSnapshot, Operation } from '../../ir/operation';

/**
 * The narrow slice of a host backend a facade run needs: read the current
 * selection, hydrate the readable snapshots, mint fresh ids, and land the drained
 * op stream as one labeled commit. Mirrors `runEdit`'s `MinimalBackend`.
 */
interface MinimalBackend {
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  commit(label: string, ops: Operation[]): Promise<void>;
  newId(): NodeId;
}

/** What `buildFacade` receives — the recorder tx plus the hydrated read-model. */
export interface FacadeContext {
  tx: Tx;
  hydrated: ReadonlyMap<NodeId, NodeSnapshot>;
  selectionIds: readonly NodeId[];
}

const isThenable = (v: unknown): v is Promise<unknown> =>
  typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';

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
): Promise<R> {
  const selectionIds = await backend.selection();
  const hydrated = await backend.hydrate(selectionIds);
  const rec = createRecorder(hydrated, selectionIds, backend.newId);
  const facade = buildFacade({ tx: rec.tx, hydrated, selectionIds });
  let result: R;
  try {
    result = pluginFn(facade);
    if (isThenable(result)) {
      throw new Error('plugin must be synchronous — no `await` inside; do async work outside the plugin run');
    }
  } finally {
    rec.revoke();
  }
  await backend.commit(label, rec.drain());
  return result;
}
