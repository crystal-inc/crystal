import type { ForestInsertSlices } from '@repo/workspace/operations';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { isDocumentHidden, onDocumentHidden } from './documentVisibility';

/**
 * How a landing's document write shares the thread with the canvas: slices
 * of at most 8 ms, each waiting for the next frame to run first (a task,
 * where nothing draws frames or the page is hidden).
 */
export const LANDING_WRITE_SLICES: ForestInsertSlices = {
  budgetMs: 8,
  yield: () => {
    if (typeof requestAnimationFrame !== 'function' || isDocumentHidden())
      return MAIN_THREAD_WRITE_SLICES.yield();
    return new Promise<void>((resolve) => {
      const stop = onDocumentHidden(() => {
        stop();
        MAIN_THREAD_WRITE_SLICES.yield().then(resolve);
      });
      requestAnimationFrame(() => {
        stop();
        setTimeout(resolve, 0);
      });
    });
  },
};
