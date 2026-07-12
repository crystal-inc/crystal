import { createRecorder } from '../universal/recorder';
import type { NodeId, NodeSnapshot, Operation } from '../../ir/operation';
import { type DegradeSink, emitDegrades } from '../../degrade';
import {
  type FacadeContext,
  type RichReadBackend,
  type RichReadView,
  loadRichView,
  toScalarSnapshot,
} from '../facade/runWithFacade';

/**
 * The per-ACTION boundary of a long-lived plugin session (R3) — the ASYNC
 * counterpart of `runWithFacade`.
 *
 * A one-shot `runWithFacade` run is ONE sync commit for the whole plugin. A
 * session instead runs `main()`, then reacts to UI messages + scene events over
 * time, and EACH reaction is its own labeled undo entry. `runAction` is that one
 * boundary: it reloads the rich reads (so a later action sees earlier actions'
 * committed writes), records the handler's writes, and lands them as EXACTLY ONE
 * labeled commit — with async handlers ALLOWED (the sync-only bound is dropped).
 */

/** The reads one action is opened over: the current selection, a synchronous rich view, and the scalar hydration the recorder writes off. */
export interface ActionReads {
  selectionIds: readonly NodeId[];
  rich: RichReadView;
  hydrated: Map<NodeId, NodeSnapshot>;
}

/**
 * Load the async reads (selection + the rich page tree) an action records
 * against — ONE host round-trip. Reuses the same `loadRichView` +
 * `toScalarSnapshot` the one-shot rich path (`runWithFacadeRich`) uses, so the
 * two never diverge.
 */
export async function loadActionReads(backend: RichReadBackend): Promise<ActionReads> {
  const selectionIds = await backend.selection();
  const rich = await loadRichView(backend);
  const hydrated = new Map<NodeId, NodeSnapshot>();
  for (const n of rich.findAll()) hydrated.set(n.id, toScalarSnapshot(n));
  for (const n of rich.selection) hydrated.set(n.id, toScalarSnapshot(n)); // selection is the fresher read — it wins
  return { selectionIds, rich, hydrated };
}

/** A recorder + façade opened over already-loaded reads (SYNC — no host round-trip). */
export interface OpenRecorder<F> {
  readonly facade: F;
  /** The op stream recorded so far (a copy). */
  drain(): Operation[];
  /** Revoke the recorder's staged proxies. */
  revoke(): void;
}

/** Open a recorder + build the façade over pre-loaded reads. Split out of {@link runAction} so a mid-action commit boundary can reopen synchronously. */
export function openRecorder<F>(
  reads: ActionReads,
  newId: () => NodeId,
  buildFacade: (ctx: FacadeContext) => F,
): OpenRecorder<F> {
  const rec = createRecorder(reads.hydrated, reads.selectionIds, newId);
  const facade = buildFacade({
    tx: rec.tx,
    hydrated: reads.hydrated,
    selectionIds: reads.selectionIds,
    rich: reads.rich,
  });
  return { facade, drain: () => rec.drain(), revoke: () => rec.revoke() };
}

/**
 * Run one handler as EXACTLY ONE labeled commit — the reference per-action
 * boundary. Reloads reads, records, `await`s the handler (thenables allowed),
 * `revoke()`s in `finally`, then commits the drained stream. A THROWING handler
 * revokes WITHOUT committing (the commit sits after the try/finally), so a
 * rejected action leaves no partial write on the host.
 */
export async function runAction<F, R>(
  backend: RichReadBackend,
  label: string,
  buildFacade: (ctx: FacadeContext) => F,
  handler: (facade: F) => R | Promise<R>,
  onDegrade?: DegradeSink,
): Promise<R> {
  const reads = await loadActionReads(backend);
  const action = openRecorder(reads, backend.newId, buildFacade);
  let result: R;
  try {
    result = await handler(action.facade);
  } finally {
    action.revoke();
  }
  emitDegrades(await backend.commit(label, action.drain()), onDegrade);
  return result;
}

/**
 * The session-scoped action runner the host façade closes over. A stable session
 * façade holds ONE reference; its scene ops delegate to {@link current} — the
 * inner recorder-backed façade of whatever action is live right now. Each
 * `run(label, handler)` opens an action, sets it current for the handler's
 * duration, and commits once.
 */
export interface SessionActionRunner<F> {
  /** Run `handler` as ONE labeled commit; the façade's scene ops delegate to this action's inner façade for its duration. */
  run<R>(label: string, handler: () => R | Promise<R>): Promise<R>;
  /** The current action's inner façade — throws when no action is live (a scene op reached outside any boundary). */
  current(): F;
  /** figma.commitUndo — commit the ops staged so far and continue in a fresh recorder (a SECOND undo entry). No-op outside an action. */
  commitBoundary(): void;
}

/** Thrown when a scene op is reached with no active action boundary (should not happen — `main()` and every handler run inside one). */
export class NoActiveActionError extends Error {
  constructor() {
    super('plugin session: no active action boundary — a scene op ran outside main() and outside any event/message handler');
    this.name = 'NoActiveActionError';
  }
}

/**
 * Build a {@link SessionActionRunner}. Actions use a save/restore of `current`
 * (NOT a serializing queue) so an event that fires while a handler `await`s
 * never deadlocks — matching the cooperative single-thread model both hosts
 * assume. `commitBoundary` (figma.commitUndo) drains + commits the current
 * segment and reopens a fresh recorder off the SAME reads, so the ops that
 * follow land as a separate undo entry; those segment commits are chained so
 * they always precede the action's final commit.
 */
export function createSessionActionRunner<F>(
  backend: RichReadBackend,
  buildFacade: (ctx: FacadeContext) => F,
  onDegrade?: DegradeSink,
): SessionActionRunner<F> {
  let current: OpenRecorder<F> | undefined;
  let currentReads: ActionReads | undefined;
  let currentLabel = 'plugin: action';
  let commitChain: Promise<void> = Promise.resolve();

  async function run<R>(label: string, handler: () => R | Promise<R>): Promise<R> {
    const prev = current;
    const prevReads = currentReads;
    const prevLabel = currentLabel;
    const reads = await loadActionReads(backend);
    current = openRecorder(reads, backend.newId, buildFacade);
    currentReads = reads;
    currentLabel = label;
    let threw = false;
    try {
      return await handler();
    } catch (e) {
      threw = true;
      throw e;
    } finally {
      // `commitBoundary` may have swapped `current` mid-handler — commit the LATEST.
      const latest = current!;
      latest.revoke();
      if (!threw) {
        await commitChain; // flush any commitUndo segments first, in order
        emitDegrades(await backend.commit(label, latest.drain()), onDegrade);
      }
      current = prev;
      currentReads = prevReads;
      currentLabel = prevLabel;
    }
  }

  function commitBoundary(): void {
    const action = current;
    const reads = currentReads;
    const label = currentLabel;
    if (!action || !reads) return; // outside an action → nothing to bound
    const ops = action.drain();
    action.revoke();
    current = openRecorder(reads, backend.newId, buildFacade); // sync reopen off the same reads
    commitChain = commitChain.then(async () => emitDegrades(await backend.commit(label, ops), onDegrade));
  }

  function currentFacade(): F {
    if (!current) throw new NoActiveActionError();
    return current.facade;
  }

  return { run, current: currentFacade, commitBoundary };
}
