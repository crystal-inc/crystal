import type { ForestInsertSlices } from '@repo/workspace/operations';

/**
 * How a landing's document write shares the thread with the canvas: slices
 * of at most 8 ms, each waiting for the next frame to run first (a task,
 * where nothing draws frames).
 */
export const LANDING_WRITE_SLICES: ForestInsertSlices = {
  budgetMs: 8,
  yield: () =>
    new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function')
        requestAnimationFrame(() => setTimeout(resolve, 0));
      else setTimeout(resolve, 0);
    }),
};
