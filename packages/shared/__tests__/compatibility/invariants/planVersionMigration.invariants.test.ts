import fc from 'fast-check';
import { expect, it } from 'vitest';
import { planVersionMigration } from '../../../src/compatibility';

const steps = [
  { id: 'two', fromVersion: 1, toVersion: 2 },
  { id: 'three', fromVersion: 2, toVersion: 3 },
  { id: 'four', fromVersion: 3, toVersion: 4 },
  { id: 'five', fromVersion: 4, toVersion: 5 },
];

it('plans the same transitions regardless of registration order, retaining the input', () => {
  fc.assert(
    fc.property(
      fc.shuffledSubarray(steps, { minLength: 4, maxLength: 4 }),
      (registered) => {
        const before = structuredClone(registered);
        const result = planVersionMigration(1, {
          family: 'preferences',
          minimumVersion: 1,
          currentVersion: 5,
          steps: registered,
        });
        expect(result.map((step) => step.id)).toEqual([
          'two',
          'three',
          'four',
          'five',
        ]);
        expect(registered).toEqual(before);
      },
    ),
    { seed: 20261109, numRuns: 64 },
  );
});
