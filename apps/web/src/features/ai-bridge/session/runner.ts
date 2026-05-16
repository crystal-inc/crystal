import type { WorkspaceDoc } from '@repo/workspace';
import type { SessionAPI } from '@repo/ai/bridge';
import { createOperationsAPI } from '../write';
import { createSceneReads } from '@/features/workspace-surface/reads/scene';

const baseOps = createOperationsAPI();

export function createSession(doc: WorkspaceDoc) {
  return async function session<T>(
    label: string,
    fn: (sess: SessionAPI) => Promise<T>,
    ctx: { runId: string; signal: AbortSignal },
  ): Promise<T> {
    const sceneReads = createSceneReads(doc);
    let rolledBack = false;
    const _checkpoints: string[] = [];

    const sess: SessionAPI = {
      ...baseOps,
      snapshot: () => sceneReads.snapshot(),
      checkpoint(_cpLabel: string) { _checkpoints.push(_cpLabel); },
      async rollback() {
        rolledBack = true;
        // MVP1: rollback is a no-op marker. Inverse-op tracking deferred to MVP2
        // when a concrete experiment needs it.
      },
    };

    let result!: T;
    let captured = false;
    let error: unknown;

    // Wrap the entire session in a labeled transact at the doc level so all
    // writes inside become one undo entry (Yjs merges within captureTimeout).
    doc.labeledTransact(label, () => {
      fn(sess).then(
        (r) => { result = r; captured = true; },
        (e) => { error = e; captured = true; },
      );
    });

    // Drain microtasks so sync-resolving fn settles before we read result.
    await Promise.resolve();

    if (ctx.signal.aborted && !captured) {
      // signal-driven abort during sync path — leave partial state (default B)
    }

    if (error) throw error;

    if (rolledBack) {
      console.warn('[ai-bridge] session.rollback() called — full rollback support deferred to MVP2');
    }

    return result;
  };
}
