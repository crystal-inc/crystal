/**
 * A nestable hold on a Yjs document's outbound updates, opened by an atomic
 * action so a sender (the realtime client) can publish everything the action
 * wrote as one update. The hold only signals; the sender owns the buffering,
 * so a document without a sender pays nothing.
 */
export class OutboundHold {
  private depth = 0;
  private readonly releaseListeners = new Set<() => void>();

  get held(): boolean {
    return this.depth > 0;
  }

  /** Returns the idempotent release; listeners run when the last hold ends. */
  hold(): () => void {
    this.depth += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.depth -= 1;
      if (this.depth > 0) return;
      let failure: { error: unknown } | null = null;
      for (const listener of [...this.releaseListeners]) {
        try {
          listener();
        } catch (error) {
          failure ??= { error };
        }
      }
      if (failure) throw failure.error;
    };
  }

  onRelease(listener: () => void): () => void {
    this.releaseListeners.add(listener);
    return () => {
      this.releaseListeners.delete(listener);
    };
  }
}
