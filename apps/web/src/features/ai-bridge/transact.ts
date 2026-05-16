import type { WorkspaceDoc } from '@repo/workspace';
import type { OperationsAPI } from '@repo/ai/bridge';
import { createOperationsAPI } from './write';

const ops = createOperationsAPI();

export function createTransact(doc: WorkspaceDoc) {
  return async function transact<T>(
    label: string,
    fn: (api: OperationsAPI) => Promise<T>,
    _ctx: { runId: string; signal: AbortSignal },
  ): Promise<T> {
    // labeledTransact is synchronous in Yjs. Y.UndoManager's captureTimeout
    // window groups adjacent transactions automatically when they share the
    // same origin, so wrapping the entire fn in one labeledTransact() ensures
    // the resulting undo entry carries `label` and merges every write inside.
    //
    // The fn is allowed to be async, but writes must happen inside this single
    // labeledTransact call. The implementation collects the result via the
    // returned promise — Yjs doesn't natively span async work in one txn, so
    // for true async-bridging work the caller should use session() instead.
    let result!: T;
    let error: unknown;
    let captured = false;
    doc.labeledTransact(label, () => {
      // Kick off fn; it will write to ops synchronously (ops are CRDT writes
      // that resolve sync internally). The .then chain captures the result
      // after the transact returns control.
      fn(ops).then(
        (r) => { result = r; captured = true; },
        (e) => { error = e; captured = true; },
      );
    });
    // Wait one microtask to let the sync-resolving promise from fn settle.
    await Promise.resolve();
    if (!captured) {
      // fn was truly async — flag it. Pass through anyway; callers should use session().
      console.warn('[ai-bridge] transact() fn was async; writes after first await fall outside the labeled txn. Use session() for async work.');
    }
    if (error) throw error;
    return result;
  };
}
