export type InteractionGeneration = number;

/**
 * Owns asynchronous work started by editor interactions.
 *
 * Reset first freezes new input and advances the generation, making every
 * pre-reset token stale. It then waits for already-tracked work to settle before
 * the document baseline is rebuilt. Rejections remain observable to the caller
 * that owns the task, but cannot make the reset drain itself reject.
 */
export class InteractionTaskScope {
  private generation = 0;
  private cancellationRevision = 0;
  private frozen = false;
  private readonly pending = new Set<Promise<unknown>>();

  /** Retire presentation completions without cancelling already accepted writes. */
  cancelPresentation(): void {
    this.cancellationRevision += 1;
  }
  capturePresentation(): number {
    return this.cancellationRevision;
  }
  isPresentationCurrent(revision: number): boolean {
    return revision === this.cancellationRevision && !this.frozen;
  }

  canStart(): boolean {
    return !this.frozen;
  }

  capture(): InteractionGeneration {
    return this.generation;
  }

  isCurrent(generation: InteractionGeneration): boolean {
    return !this.frozen && generation === this.generation;
  }

  track<T>(task: Promise<T>): Promise<T> {
    const tracked = task.finally(() => {
      this.pending.delete(tracked);
    });
    this.pending.add(tracked);
    return tracked;
  }

  /** Wait for tasks present now; a shortcut may itself be tracked after this call. */
  async awaitCurrentTasks(): Promise<void> {
    await Promise.allSettled([...this.pending]);
  }

  /** Freeze input immediately so reset-owned cancellation can be queued safely. */
  freeze(): void {
    if (!this.frozen) {
      this.cancelPresentation();
      this.frozen = true;
      this.generation += 1;
    }
  }

  async beginReset(): Promise<void> {
    this.freeze();
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
  }

  endReset(): void {
    this.frozen = false;
  }
}
