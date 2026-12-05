import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { LayeredMap } from '../../../src/collections/LayeredMap';

const key = fc.integer({ min: 0, max: 12 });
const write = fc.oneof(
  fc.record({ kind: fc.constant('set' as const), key, value: fc.nat(99) }),
  fc.record({ kind: fc.constant('delete' as const), key }),
);

it.prop([
  fc.array(fc.tuple(key, fc.nat(99)), { maxLength: 10 }),
  fc.array(fc.array(write, { maxLength: 8 }), { maxLength: 4 }),
])(
  '[LM-1] a layered map reads exactly as a copied native Map, layer over layer',
  (baseEntries, layers) => {
    const base = new Map(baseEntries);
    let expected = new Map(base);
    let layered: ReadonlyMap<number, number> = base;
    for (const writes of layers) {
      const next = LayeredMap.over(layered);
      const copy = new Map(expected);
      for (const op of writes) {
        if (op.kind === 'set') {
          next.set(op.key, op.value);
          copy.set(op.key, op.value);
        } else {
          expect(next.delete(op.key)).toBe(copy.delete(op.key));
        }
      }
      expect([...next]).toEqual([...copy]);
      expect([...next.keys()]).toEqual([...copy.keys()]);
      expect([...next.values()]).toEqual([...copy.values()]);
      expect(next.size).toBe(copy.size);
      for (let probe = 0; probe <= 12; probe++) {
        expect(next.has(probe)).toBe(copy.has(probe));
        expect(next.get(probe)).toBe(copy.get(probe));
      }
      // The layer below is never written through.
      expect([...layered]).toEqual([...expected]);
      layered = next;
      expected = copy;
    }
  },
);
