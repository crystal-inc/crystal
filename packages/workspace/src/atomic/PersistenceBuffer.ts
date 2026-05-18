import type { BufferLifecycle } from './types';

/**
 * TODO(persistence-atomicity): replace this stub body with actual y-indexeddb
 * interception (defer storeUpdate during atomic, flush merged update on commit).
 * Needed for multiplayer atomicity and crash-recovery; not blocking single-user MVP.
 *
 * MVP stub. The intent is to defer y-indexeddb writes until the atomic commits
 * so a crash mid-action leaves no half-applied state in IDB. Implementing
 * this properly requires intercepting `IndexeddbPersistence`'s internal
 * `_storeUpdate` listener — fragile and underscore-prefixed.
 *
 * For single-user MVP, y-indexeddb writes per-Yjs-transaction. Each write is
 * IDB-atomic, so the doc never reaches a corrupt state — but a crash mid-
 * atomic can leave a semantically partial action persisted (e.g. instance
 * created but child move not yet flushed). On reload the user sees the
 * partial state; they can fix it manually.
 *
 * The class is included as a stub now to:
 *   • keep the `AtomicContext` orchestration shape stable (one line per
 *     buffer; no future refactor needed when we wire it up properly)
 *   • document the intent so the gap is visible in code, not just spec
 *   • give the integration test a real target to call without errors
 *
 * Replace this file's body with the proper interception when multiplayer
 * or crash-recovery requirements arrive. The public interface
 * (`open` / `commit` / `discard`) stays.
 */
export class PersistenceBuffer implements BufferLifecycle {
  private active = false;

  open(): void {
    if (this.active) throw new Error('PersistenceBuffer already open');
    this.active = true;
  }

  commit(): void {
    this.active = false;
  }

  discard(): void {
    this.active = false;
  }
}
