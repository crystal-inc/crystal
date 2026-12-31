import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { PersistentPositionedMap } from '../../../src/collections/PersistentPositionedMap';

type Entry = { key: string; value: number; position: number };

const ordered = (model: ReadonlyMap<string, Entry>) =>
  [...model.values()].sort((left, right) => left.position - right.position);

/** Enough entries that writes land in, split and join several blocks. */
const initialSize = fc.constantFrom(0, 1, 64, 65, 900, 5_000);
const writes = fc.array(
  fc.record({
    remove: fc.boolean(),
    slot: fc.nat(5_200),
    at: fc.nat(10_400),
    span: fc.constantFrom(1, 1, 1, 300, 900),
  }),
  { maxLength: 40 },
);

describe('PersistentPositionedMap', () => {
  it('reads as the entries sorted by position, after any writes', () => {
    fc.assert(
      fc.property(initialSize, writes, (size, steps) => {
        const model = new Map<string, Entry>();
        for (let slot = 0; slot < size; slot += 1)
          model.set(`k${slot}`, {
            key: `k${slot}`,
            value: slot,
            position: slot * 2,
          });
        let map = PersistentPositionedMap.from(ordered(model));
        const initial = map;
        const initialEntries = [...map];
        const taken = new Set([...model.values()].map((e) => e.position));
        for (const [step, { remove, slot, at, span }] of steps.entries()) {
          for (let offset = 0; offset < span; offset += 1) {
            const key = `k${slot + offset}`;
            const held = model.get(key);
            if (remove) {
              model.delete(key);
              if (held) taken.delete(held.position);
              map = map.without(key);
              continue;
            }
            const position = taken.has(at + offset)
              ? (held?.position ?? 20_000 + step * 1_000 + offset)
              : at + offset;
            if (held) taken.delete(held.position);
            taken.add(position);
            model.set(key, { key, value: step, position });
            map = map.withEntry({ key, value: step, position });
          }
        }
        expect([...initial]).toEqual(initialEntries);
        const expected = ordered(model);
        expect([...map]).toEqual(expected.map((e) => [e.key, e.value]));
        expect([...map.keys()]).toEqual(expected.map((e) => e.key));
        expect([...map.values()]).toEqual(expected.map((e) => e.value));
        expect(map.size).toBe(expected.length);
        for (const { key, value, position } of expected) {
          expect(map.get(key)).toBe(value);
          expect(map.positionOf(key)).toBe(position);
        }
      }),
      { numRuns: 60 },
    );
  });

  it('lets keys trade places in one edit', () => {
    const entries = ['a', 'b', 'c'].map((key, position) => ({
      key,
      value: position,
      position,
    }));
    const map = PersistentPositionedMap.from(entries);
    const traded = map.withChanges(
      ['a', 'c'],
      [
        { key: 'a', value: 0, position: 2 },
        { key: 'c', value: 2, position: 0 },
      ],
    );
    expect([...traded.keys()]).toEqual(['c', 'b', 'a']);
    expect([...map.keys()]).toEqual(['a', 'b', 'c']);
  });

  it('refuses to put two keys in one place', () => {
    const map = PersistentPositionedMap.from([
      { key: 'a', value: 1, position: 5 },
    ]);
    expect(() => map.withEntry({ key: 'b', value: 2, position: 5 })).toThrow(
      'already taken',
    );
  });

  it('answers the same map when nothing changes', () => {
    const map = PersistentPositionedMap.from([
      { key: 'a', value: 1, position: 5 },
    ]);
    expect(map.withEntry({ key: 'a', value: 1, position: 5 })).toBe(map);
    expect(map.without('b')).toBe(map);
  });
});
