import type { ForestInsertSlices } from './insertNodeForest';

/**
 * Drive a stepwise computation (a generator that suspends between units of
 * work) in slices of at most `slices.budgetMs`, waiting for `turn` between
 * them, and answer what it returns. At least one step runs per slice.
 */
export async function runStepsInSlices<T>(
  steps: Generator<unknown, T, void>,
  slices: Pick<ForestInsertSlices, 'budgetMs' | 'yield'>,
  turn: () => Promise<void> = slices.yield,
): Promise<T> {
  for (;;) {
    const started = performance.now();
    let next = steps.next();
    while (!next.done && performance.now() - started < slices.budgetMs)
      next = steps.next();
    if (next.done) return next.value;
    await turn();
  }
}
