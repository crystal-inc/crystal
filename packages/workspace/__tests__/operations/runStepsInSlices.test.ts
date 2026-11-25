import { describe, expect, it } from 'vitest';
import { runStepsInSlices } from '../../src/operations';

function* counted(steps: number, log: string[]): Generator<void, string, void> {
  for (let step = 0; step < steps; step += 1) {
    log.push(`step ${step}`);
    yield;
  }
  return 'done';
}

describe('runStepsInSlices', () => {
  it('answers what the steps return without a turn when they fit one slice', async () => {
    const log: string[] = [];
    const value = await runStepsInSlices(counted(3, log), {
      budgetMs: 1_000,
      yield: async () => {
        log.push('turn');
      },
    });
    expect(value).toBe('done');
    expect(log).toEqual(['step 0', 'step 1', 'step 2']);
  });

  it('runs one step per slice when every step overruns the budget, taking a turn between', async () => {
    const log: string[] = [];
    const value = await runStepsInSlices(
      counted(3, log),
      {
        budgetMs: 0,
        yield: async () => {
          log.push('slice turn');
        },
      },
      async () => {
        log.push('turn');
      },
    );
    expect(value).toBe('done');
    expect(log).toEqual(['step 0', 'turn', 'step 1', 'turn', 'step 2', 'turn']);
  });
});
