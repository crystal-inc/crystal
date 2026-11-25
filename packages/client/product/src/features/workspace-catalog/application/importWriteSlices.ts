import type { WriteSlices } from '@repo/workspace/operations';

/**
 * How a file import's document write shares the thread while it fills a new
 * workspace: slices of at most 8 ms, each followed by a task, so input and
 * frames run between them. A task rather than a frame, because the file may
 * have no canvas yet and a hidden tab draws no frames: the import still ends.
 */
export const IMPORT_WRITE_SLICES: WriteSlices = {
  budgetMs: 8,
  yield: yieldToHost,
};

interface PrioritizedScheduler {
  readonly yield?: () => Promise<void>;
}

function yieldToHost(): Promise<void> {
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
