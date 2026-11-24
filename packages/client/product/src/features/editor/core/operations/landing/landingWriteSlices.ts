import type { ForestInsertSlices } from '@repo/workspace/operations';

/**
 * How a landing's document write shares the thread with the canvas: slices
 * of at most 8 ms, each waiting for the next frame to run first.
 */
export const LANDING_WRITE_SLICES: ForestInsertSlices = {
  budgetMs: 8,
  yield: () =>
    new Promise((resolve) =>
      requestAnimationFrame(() => setTimeout(resolve, 0)),
    ),
};
