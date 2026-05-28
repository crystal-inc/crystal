/**
 * Two-tier work scheduler for SDF glyph bakes.
 *
 * Foreground = user-typed novel codepoint that's not yet baked. Jumps the
 * queue so the next BitmapText recompute finds the glyph ready.
 *
 * Background = eager subset bakes triggered at font register time. Yields
 * to any foreground work waiting in the queue.
 *
 * The queue runs one work function at a time (single in-flight slot) — it
 * does NOT do the bake itself. Each work function calls into the worker
 * pool internally. Sequential dispatch keeps the SDF worker host's
 * postMessage queue predictable and avoids interleaving partial responses
 * from concurrent bake requests targeting the same font.
 *
 * In-flight work is NOT preempted. A foreground job enqueued while a
 * background job runs waits for that background job to finish before it
 * starts — but it runs ahead of any background jobs queued after it.
 * This is "good enough" for our workload because individual bakes are
 * short (≤ ~600ms for a full Latin subset).
 */

export interface PriorityBakeQueue {
  enqueueForeground(work: () => Promise<void>): Promise<void>;
  enqueueBackground(work: () => Promise<void>): Promise<void>;
  drain(): Promise<void>;
}

export function createPriorityBakeQueue(): PriorityBakeQueue {
  const foreground: Array<() => Promise<void>> = [];
  const background: Array<() => Promise<void>> = [];
  let processing = false;
  let drainResolvers: Array<() => void> = [];

  async function processNext(): Promise<void> {
    if (processing) return;
    processing = true;
    try {
      while (foreground.length > 0 || background.length > 0) {
        const work = foreground.shift() ?? background.shift();
        if (!work) break;
        try {
          await work();
        } catch (e) {
          // Caller already has the rejection routed through the enqueue
          // Promise. Swallow here so the loop keeps draining subsequent
          // jobs — one failure shouldn't halt the queue. Log so the
          // failure is visible during debugging instead of silently
          // disappearing into the catch.
          console.warn('[priorityBakeQueue] work failed:', e);
        }
      }
    } finally {
      processing = false;
      if (foreground.length === 0 && background.length === 0) {
        const r = drainResolvers;
        drainResolvers = [];
        for (const resolve of r) resolve();
      }
    }
  }

  return {
    enqueueForeground(work) {
      const p = new Promise<void>((resolve, reject) => {
        foreground.push(async () => {
          try {
            await work();
            resolve();
          } catch (e) {
            reject(e);
          }
        });
      });
      void processNext();
      return p;
    },
    enqueueBackground(work) {
      const p = new Promise<void>((resolve, reject) => {
        background.push(async () => {
          try {
            await work();
            resolve();
          } catch (e) {
            reject(e);
          }
        });
      });
      void processNext();
      return p;
    },
    drain() {
      if (!processing && foreground.length === 0 && background.length === 0) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        drainResolvers.push(resolve);
      });
    },
  };
}
