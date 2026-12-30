/** The code asked for more work than any copied design needs. */
export class EvaluationLimitError extends Error {}

/** Longest list or text one operation may make. */
export const MAX_LENGTH = 1_000_000;
const MAX_STEPS = 10_000_000;
const MAX_VISITS = 5_000_000;
const MAX_COPIED = 20_000_000;
/** Far above any design's text, with room for the pictures written into it. */
const MAX_WRITTEN = 200_000_000;

/**
 * What one import may spend in all, however its work is spread over components, values and
 * layers. Values share their parts, so a few lines can stand for a drawing without end: whoever
 * walks or copies one pays for all of it, before the work.
 */
export class EvaluationBudget {
  private steps = 0;
  private visits = 0;
  private copied = 0;
  private written = 0;

  /** One node of code worked out. */
  step(): void {
    if (++this.steps > MAX_STEPS) throw new EvaluationLimitError('steps');
  }

  /** One value, element or property walked over. */
  visit(): void {
    if (++this.visits > MAX_VISITS) throw new EvaluationLimitError('values');
  }

  /** Items or characters an operation reads or makes. */
  copy(length: number): void {
    this.copied += length;
    if (this.copied > MAX_COPIED) throw new EvaluationLimitError('copies');
  }

  /** Characters of the page written out. */
  write(length: number): void {
    this.written += length;
    if (this.written > MAX_WRITTEN) throw new EvaluationLimitError('page size');
  }

  /** The values of nested lists, in order. */
  *leaves(value: unknown): Generator<unknown> {
    this.visit();
    if (!Array.isArray(value)) yield value;
    else for (const item of value) yield* this.leaves(item);
  }
}
