import fc from 'fast-check';
import { expect, it } from 'vitest';
import { differingKeys, PersistentMap } from '../../src/utils/persistentMap';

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

type Op = typeof op extends fc.Arbitrary<infer T> ? T : never;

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

it('names the keys two versions differ at, in the order a full comparison finds them', () => {
  const naive = (
    from: ReadonlyMap<number, number>,
    to: ReadonlyMap<number, number>,
  ) => [
    ...[...to].flatMap(([key, value]) =>
      !from.has(key) || from.get(key) !== value ? [key] : [],
    ),
    ...[...from.keys()].filter((key) => !to.has(key)),
  ];
  let shared = 0;
  fc.assert(
    fc.property(fc.array(op, { minLength: 150, maxLength: 400 }), (ops) => {
      const map = new PersistentMap<number, number>();
      const taken: ReadonlyMap<number, number>[] = [];
      for (const step of ops) {
        if (step.kind === 'set') map.set(step.key, step.value);
        else if (step.kind === 'delete') map.delete(step.key);
        else if (step.kind === 'clear') map.clear();
        else taken.push(map.snapshot());
      }
      taken.push(map.snapshot(), new Map(map));
      for (const from of taken)
        for (const to of taken) {
          const keys = differingKeys(from, to);
          expect(keys).toEqual(naive(from, to));
          if (keys.length > 1) shared += 1;
        }
    }),
    { numRuns: 40, endOnFailure: true },
  );
  expect(shared).toBeGreaterThan(0);
});

it('starts from the contents of another map, and leaves that map alone', () => {
  const run = (map: PersistentMap<number, number>, ops: readonly Op[]) => {
    for (const step of ops)
      if (step.kind === 'set') map.set(step.key, step.value);
      else if (step.kind === 'delete') map.delete(step.key);
      else if (step.kind === 'clear') map.clear();
  };
  fc.assert(
    fc.property(
      fc.array(op, { maxLength: 300 }),
      fc.array(op, { maxLength: 300 }),
      fc.boolean(),
      (first, second, plain) => {
        const source = new PersistentMap<number, number>();
        run(source, first);
        const from = plain ? new Map(source) : source.snapshot();
        const held = [...from];
        const map = new PersistentMap(from);
        const native = new Map(from);
        run(map, second);
        for (const step of second)
          if (step.kind === 'set') native.set(step.key, step.value);
          else if (step.kind === 'delete') native.delete(step.key);
          else if (step.kind === 'clear') native.clear();
        expect([...map]).toEqual([...native]);
        expect([...map.snapshot()]).toEqual([...native]);
        expect(map.snapshot().size).toBe(native.size);
        expect([...from]).toEqual(held);
      },
    ),
    { numRuns: 60, endOnFailure: true },
  );
});
