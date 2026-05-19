import type { BufferLifecycle } from './types';

/**
 * TODO(persistence-atomicity): MVP stub — body is intentionally empty.
 *
 * Intent: defer y-indexeddb writes until the atomic commits so a crash
 * mid-action leaves no half-applied state persisted to IDB. Needed for
 * multiplayer atomicity and crash-recovery; not blocking single-user MVP.
 *
 * Current single-user behavior: y-indexeddb writes per-Yjs-transaction.
 * Each individual write is IDB-atomic so the doc never reaches a corrupt
 * state at the storage level — but a crash mid-atomic can leave a
 * semantically partial action persisted (e.g. instance created, child
 * move not yet flushed). On reload the user sees the partial state.
 *
 * Class shipped as a stub now so `AtomicContext` orchestration shape stays
 * stable (one line per buffer) and the integration test has a real target
 * to call. Public interface (`open` / `commit` / `discard`) is the contract;
 * the eventual implementation just fills in the bodies.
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
