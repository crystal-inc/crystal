import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { expect } from 'vitest';
import type { NodeComponents } from '../../../src/nodes/types';
import { RecentChanges } from '../../../src/scene/RecentChanges';

const action = fc.record({
  kind: fc.constantFrom('touch', 'full', 'batch', 'drain'),
  id: fc.constantFrom('a', 'b', 'c'),
  keys: fc.uniqueArray(
    fc.constantFrom<keyof NodeComponents>('transform', 'fills', 'appearance'),
  ),
  precision: fc.option(fc.boolean(), { nil: undefined }),
});

it.prop([fc.array(action, { maxLength: 100 })], { numRuns: 1000 })(
  'a drain matches independently accumulated membership, prefixes and precision and remains detached',
  (actions) => {
    const journal = new RecentChanges();
    const ids = new Set<string>();
    const full = new Set<string>();
    const touches = new Map<string, Set<keyof NodeComponents>>();
    const precision = new Map<string, boolean>();
    const published: Array<{
      snapshot: ReturnType<RecentChanges['drainNodeChanges']>;
      expected: unknown;
    }> = [];
    const drain = () => {
      const expected = new Map(
        [...ids].map((id) => [
          id,
          {
            touched: touches.has(id) ? new Set(touches.get(id)) : undefined,
            positionOnly: precision.get(id),
          },
        ]),
      );
      const snapshot = journal.drainNodeChanges();
      expect(
        new Map(
          [...snapshot].map(([id, row]) => [
            id,
            {
              touched: row.touched,
              positionOnly: row.positionOnly,
            },
          ]),
        ),
      ).toEqual(expected);
      expect([...snapshot.keys()]).toEqual([...ids]);
      published.push({ snapshot, expected });
      ids.clear();
      full.clear();
      touches.clear();
      precision.clear();
    };
    for (const action of actions) {
      if (action.kind === 'drain') {
        drain();
        continue;
      }
      if (action.kind === 'batch') {
        journal.clearBatch();
        continue;
      }
      ids.add(action.id);
      if (action.kind === 'full') {
        full.add(action.id);
        touches.delete(action.id);
        precision.delete(action.id);
        journal.recordChanged(action.id, true);
      } else {
        if (!full.has(action.id)) {
          if (action.keys.length > 0) {
            const keys =
              touches.get(action.id) ?? new Set<keyof NodeComponents>();
            action.keys.forEach((key) => keys.add(key));
            touches.set(action.id, keys);
          }
          if (action.precision !== undefined)
            precision.set(
              action.id,
              (precision.get(action.id) ?? true) && action.precision,
            );
        }
        journal.recordTouchedChange(
          action.id,
          new Set(action.keys),
          action.precision,
          false,
        );
      }
    }
    drain();
    for (const { snapshot, expected } of published)
      expect(
        new Map(
          [...snapshot].map(([id, row]) => [
            id,
            {
              touched: row.touched,
              positionOnly: row.positionOnly,
            },
          ]),
        ),
      ).toEqual(expected);
  },
);
