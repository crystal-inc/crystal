/** One frame budget: anything longer is felt as a stall. */
export const FRAME_BUDGET_MS = 16;

/**
 * How a sequence of main-thread tasks feels: the longest one, how many ran
 * over a frame, and how much time in total they spent over it.
 */
export function stallOf(tasksMs: readonly number[]) {
  return {
    longestTaskMs: Math.round(Math.max(0, ...tasksMs)),
    tasksOverBudget: tasksMs.filter((ms) => ms > FRAME_BUDGET_MS).length,
    blockingMs: Math.round(
      tasksMs.reduce((sum, ms) => sum + Math.max(0, ms - FRAME_BUDGET_MS), 0),
    ),
  };
}
