import fc from 'fast-check';
import { expect, it } from 'vitest';
import { PersistentMap } from '../../src/utils/persistentMap';

// Snapshots are rare so changes outgrow the fold threshold between them.
const op = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constant('set' as const),
      key: fc.integer({ min: 0, max: 150 }),
      value: fc.integer(),
    }),
    weight: 240,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('delete' as const),
      key: fc.integer({ min: 0, max: 150 }),
    }),
    weight: 80,
  },
  { arbitrary: fc.constant({ kind: 'snapshot' as const }), weight: 20 },
  { arbitrary: fc.constant({ kind: 'clear' as const }), weight: 1 },
);

it('reads and iterates like a native Map, and snapshots never see later writes', () => {
  fc.assert(
    fc.property(fc.array(op, { minLength: 150, maxLength: 400 }), (ops) => {
      const map = new PersistentMap<number, number>();
      const native = new Map<number, number>();
      const taken: [ReadonlyMap<number, number>, [number, number][]][] = [];
      for (const step of ops) {
        if (step.kind === 'set') {
          map.set(step.key, step.value);
          native.set(step.key, step.value);
        } else if (step.kind === 'delete') {
          expect(map.delete(step.key)).toBe(native.delete(step.key));
        } else if (step.kind === 'clear') {
          map.clear();
          native.clear();
        } else {
          taken.push([map.snapshot(), [...native]]);
        }
        expect(map.size).toBe(native.size);
      }
      expect([...map]).toEqual([...native]);
      for (const [snapshot, expected] of taken) {
        expect([...snapshot]).toEqual(expected);
        expect(snapshot.size).toBe(expected.length);
        for (const [key, value] of expected)
          expect(snapshot.get(key)).toBe(value);
        for (let key = 0; key <= 150; key++)
          expect(snapshot.has(key)).toBe(expected.some(([k]) => k === key));
      }
    }),
    { numRuns: 40, endOnFailure: true },
  );
});
