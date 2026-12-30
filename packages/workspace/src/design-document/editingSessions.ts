import type { LocalHistoryEffect } from '../undo/Undo';

/**
 * This view's text-editing target. Local UI state owned by one `WorkspaceDoc`
 * instance and never written into the Y.Doc: the `WorkspaceDoc` methods decide
 * whether a change rides history (`Undo.recordLocalEffect`) or is silent.
 *
 * Documents written before this moved out of the document may still carry a
 * legacy `editingSessions` root of per-client slots; it is recognised on
 * hydration and otherwise ignored (see `EDITING_SESSIONS`).
 */
export class LocalEditingSession {
  private nodeId: string | null = null;
  private readonly listeners = new Set<() => void>();

  get(): string | null {
    return this.nodeId;
  }

  set(nodeId: string | null): void {
    if (this.nodeId === nodeId) return;
    this.nodeId = nodeId;
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * History replay: move `from` → `to` only while the target is still `from`.
   * A later change (a silent exit, a newer session) wins over replaying an
   * older entry, as a later write to the same key does in the document.
   */
  replace(from: string | null, to: string | null): void {
    if (this.nodeId === from) this.set(to);
  }

  /** The change `from` → `to` as history replays it. */
  change(from: string | null, to: string | null): LocalHistoryEffect {
    return {
      apply: () => this.replace(from, to),
      revert: () => this.replace(to, from),
      replays: (action) => this.nodeId === (action === 'undo' ? to : from),
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.listeners.clear();
  }
}
