import type { WriteSlices } from '@repo/workspace/operations';

/**
 * How a large document write shares the main thread — a file import filling a
 * new workspace, a duplicate of thousands of layers: slices of at most 8 ms,
 * each followed by a task, so input and frames run between them. A task
 * rather than a frame, because the file may have no canvas yet and a hidden
 * tab draws no frames: the write still ends.
 */
export const MAIN_THREAD_WRITE_SLICES: WriteSlices = {
  budgetMs: 8,
  yield: yieldToHost,
};

/** The same slices, ending the write at the first yield after `signal` aborts. */
export function abortableWriteSlices(signal: AbortSignal): WriteSlices {
  return {
    ...MAIN_THREAD_WRITE_SLICES,
    yield: async () => {
      await MAIN_THREAD_WRITE_SLICES.yield();
      signal.throwIfAborted();
    },
  };
}

interface PrioritizedScheduler {
  readonly yield?: () => Promise<void>;
}

/** The next main-thread task, which neither timer clamping nor a hidden tab's throttling delays. */
export function yieldToHost(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: PrioritizedScheduler })
    .scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  // A message is a task no timer clamping or background throttling delays.
  if (typeof MessageChannel === 'function')
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  return new Promise((resolve) => setTimeout(resolve, 0));
}
