import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { expect, test } from 'vitest';
import * as Y from 'yjs';

it.prop(
  [
    fc.array(
      fc.record({
        gap: fc.oneof(fc.integer({ min: 0, max: 1000 }), fc.constant(2 ** 32)),
        len: fc.integer({ min: 1, max: 1000 }),
      }),
      { maxLength: 100 },
    ),
    fc.constantFrom(0, 2 ** 40, 2 ** 52),
  ],
  { numRuns: 1000, seed: 20261004 },
)(
  'matches independent interval membership for arbitrary gaps and large clocks',
  (input, startClock) => {
    let nextClock = startClock;
    const intervals = input.map(({ gap, len }) => {
      const clock = nextClock + gap;
      nextClock = clock + len;
      return { clock, len };
    });
    const deleted = Y.createDeleteSet();
    deleted.clients.set(42, intervals);
    const queries = [
      -1,
      0,
      NaN,
      Infinity,
      -Infinity,
      Number.MAX_SAFE_INTEGER,
      nextClock,
      ...intervals.flatMap(({ clock, len }) => [
        clock - 1,
        clock,
        clock + len - 1,
        clock + len,
      ]),
    ];
    // A deletion range is half-open. No search implementation participates
    // in this oracle, including when the queried client has no ranges.
    for (const clock of queries) {
      const expected = intervals.some(
        (range) => range.clock <= clock && clock < range.clock + range.len,
      );
      expect(Y.isDeleted(deleted, Y.createID(42, clock))).toBe(expected);
      expect(Y.isDeleted(deleted, Y.createID(43, clock))).toBe(false);
    }
  },
);

test('sparse searches near their predicted interval avoid a full binary walk', () => {
  const intervals = Array.from({ length: 10005 }, (_, i) => ({
    clock: i * 22 + 20,
    len: 2,
  }));
  let probes = 0;
  const observed = new Proxy(intervals, {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^(0|[1-9][0-9]*)$/.test(property))
        probes++;
      return Reflect.get(target, property, receiver);
    },
  });
  const deleted = Y.createDeleteSet();
  deleted.clients.set(42, observed);
  for (const index of [17, 351, 4499, 7721, 9951]) {
    const interval = intervals[index]!;
    for (const clock of [
      interval.clock,
      interval.clock + 1,
      interval.clock + 2,
    ]) {
      probes = 0;
      expect(Y.isDeleted(deleted, Y.createID(42, clock))).toBe(
        clock < interval.clock + interval.len,
      );
      expect(probes).toBeLessThanOrEqual(8);
    }
  }
});
