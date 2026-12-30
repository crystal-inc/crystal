/** The code asked for more work than any copied design needs. */
export class EvaluationLimitError extends Error {}

/*
 * These only stop work without end, which they do within a few seconds. A design of 100 000
 * layers takes about 1 200 000 visits and 14 000 000 written characters; one with 10 000
 * component instances 800 000 steps.
 */

/** Longest list or text one operation may make; a picture can be written into the code. */
export const MAX_LENGTH = 50_000_000;
const MAX_STEPS = 50_000_000;
const MAX_VISITS = 20_000_000;
const MAX_COPIED = 500_000_000;
const MAX_WRITTEN = 500_000_000;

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
