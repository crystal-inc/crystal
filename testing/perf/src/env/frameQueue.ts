/**
 * Replaces requestAnimationFrame with a drainable queue.
 *
 * The array is SWAPPED before the callbacks run, so a callback that re-arms
 * pushes into a fresh array and lands in the NEXT flush. That is what makes
 * `flushFrames(1)` exactly one frame rather than a runaway loop.
 */
export function createFrameQueue() {
  const realRaf = globalThis.requestAnimationFrame;
  const realCancel = globalThis.cancelAnimationFrame;
  let queued: FrameRequestCallback[] = [];
  let clock = 0;

  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    queued.push(cb)) as typeof globalThis.requestAnimationFrame;
  globalThis.cancelAnimationFrame =
    (() => {}) as typeof globalThis.cancelAnimationFrame;

  return {
    flushFrames(n = 1): number {
      let ran = 0;
      for (let i = 0; i < n; i += 1) {
        const batch = queued;
        queued = [];
        clock += 16;
        for (const cb of batch) {
          cb(clock);
          ran += 1;
        }
      }
      return ran;
    },
    pending(): number {
      return queued.length;
    },
    restore(): void {
      globalThis.requestAnimationFrame = realRaf;
      globalThis.cancelAnimationFrame = realCancel;
    },
  };
}
