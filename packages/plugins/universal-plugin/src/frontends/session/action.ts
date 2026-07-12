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
  /** Remove and return the segment recorded so far while keeping handles live. */
  take(): Operation[];
  /** Revoke the recorder's staged proxies. */
  revoke(): void;
}

/** Open a recorder + build the façade over pre-loaded reads. */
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
  return { facade, drain: () => rec.drain(), take: () => rec.take(), revoke: () => rec.revoke() };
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
  /** Start a host callback action and route any rejection to the session error sink. */
  dispatch(label: string, handler: () => void | Promise<void>): void;
  /** The current action's inner façade — throws when no action is live (a scene op reached outside any boundary). */
  current(): F;
  /** figma.commitUndo — take the staged segment as a SECOND undo entry while preserving live handles. No-op outside an action. */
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
 * Build a {@link SessionActionRunner}. Complete actions are serialized because
 * the stable host global has one active recorder; this keeps overlapping async
 * event/UI handlers from stealing each other's writes. `commitBoundary`
 * (figma.commitUndo) takes the current segment without revoking the recorder, so
 * held node handles and staged read-your-writes state survive while segment
 * commits remain ordered before the final action commit.
 */
export function createSessionActionRunner<F>(
  backend: RichReadBackend,
  buildFacade: (ctx: FacadeContext) => F,
  onDegrade?: DegradeSink,
  onError: (error: unknown) => void = (error) => console.error('[universal-plugin] detached action failed', error),
): SessionActionRunner<F> {
  let current: OpenRecorder<F> | undefined;
  let currentLabel = 'plugin: action';
  let commitChain: Promise<void> = Promise.resolve();
  let actionChain: Promise<void> = Promise.resolve();

  async function runOwned<R>(label: string, handler: () => R | Promise<R>): Promise<R> {
    const reads = await loadActionReads(backend);
    current = openRecorder(reads, backend.newId, buildFacade);
    currentLabel = label;
    commitChain = Promise.resolve();
    let threw = false;
    try {
      return await handler();
    } catch (e) {
      threw = true;
      throw e;
    } finally {
      // commitBoundary takes segments without swapping/revoking the recorder.
      const latest = current!;
      latest.revoke();
      try {
        await commitChain; // committed boundaries always settle before ownership moves on
        if (!threw) emitDegrades(await backend.commit(label, latest.drain()), onDegrade);
      } finally {
        current = undefined;
        currentLabel = 'plugin: action';
      }
    }
  }

  function run<R>(label: string, handler: () => R | Promise<R>): Promise<R> {
    // Host event callbacks are void-returning; the session nevertheless permits
    // async plugin handlers. Queue complete actions so only one recorder can own
    // the stable session global at a time, including across handler awaits.
    const result = actionChain.then(() => runOwned(label, handler));
    actionChain = result.then(() => undefined, () => undefined);
    return result;
  }

  function commitBoundary(): void {
    const action = current;
    const label = currentLabel;
    if (!action) return; // outside an action → nothing to bound
    // Keep the recorder and its proxies alive. Figma commitUndo splits undo
    // history; it does not invalidate node handles. Taking only the completed
    // segment also preserves the recorder's staged read-your-writes buffer.
    const ops = action.take();
    commitChain = commitChain.then(async () => emitDegrades(await backend.commit(label, ops), onDegrade));
  }

  function currentFacade(): F {
    if (!current) throw new NoActiveActionError();
    return current.facade;
  }

  function dispatch(label: string, handler: () => void | Promise<void>): void {
    void run(label, handler).catch(onError);
  }

  return { run, dispatch, current: currentFacade, commitBoundary };
}
