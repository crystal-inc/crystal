/**
 * Async work queue with priority levels. Yields between items so
 * priorityEnqueue (e.g. user typed a new codepoint) jumps the queue.
 *
 * Use case: SDF bake scheduling at boot. Doc-visible codepoints are
 * enqueued at priority 0 (highest), ASCII range at priority 1, lazy
 * variants at priority 2. While the queue is draining, a user-typed
 * codepoint can interrupt via `priorityEnqueue` and be processed before
 * the next queued item — keeps perceived typing latency low even with a
 * long bake backlog.
 */
export class PriorityBakeQueue<T> {
  private queues: T[][] = [[], [], []]; // priority 0 (highest), 1, 2
  private interrupts: T[] = [];
  private draining = false;
  private drainPromise: Promise<void> | null = null;
  constructor(private readonly process: (item: T) => Promise<void>) {}
  enqueue(item: T, priority: 0 | 1 | 2 = 1): void {
    this.queues[priority]!.push(item);
    if (!this.draining) this.drain();
  }
  priorityEnqueue(item: T): void {
    this.interrupts.push(item);
    if (!this.draining) this.drain();
  }
  drain(): Promise<void> {
    if (this.drainPromise) return this.drainPromise;
    this.drainPromise = (async () => {
      this.draining = true;
      while (this.hasWork()) {
        const item = this.dequeue();
        if (item === undefined) break;
        await this.process(item);
      }
      this.draining = false;
      this.drainPromise = null;
    })();
    return this.drainPromise;
  }
  private hasWork(): boolean {
    return this.interrupts.length > 0 || this.queues.some((q) => q.length > 0);
  }
  private dequeue(): T | undefined {
    if (this.interrupts.length > 0) return this.interrupts.shift();
    for (const q of this.queues) if (q.length > 0) return q.shift();
    return undefined;
  }
}
