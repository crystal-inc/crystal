/**
 * Property-based invariants for SpatialIndex.
 *
 * Core property: search() returns EXACTLY the set of ids whose AABB
 * intersects the query rect — cross-checked against an O(N) brute-force scan
 * using the same intersection predicate. Tested over random rect sets,
 * a random query rect, and a mix of insert / update / remove mutations.
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { SpatialIndex } from '../../../src/geometry/SpatialIndex';
import type { Bounds } from '../../../src/geometry/types';

const arbBounds = fc.record({
  x: fc.integer({ min: -1000, max: 1000 }),
  y: fc.integer({ min: -1000, max: 1000 }),
  width: fc.integer({ min: 0, max: 500 }),
  height: fc.integer({ min: 0, max: 500 }),
});

const arbEntries = fc.uniqueArray(
  fc.tuple(fc.string({ minLength: 1, maxLength: 6 }), arbBounds),
  { selector: ([id]) => id, maxLength: 40 },
);

/** AABB intersection — inclusive on touching edges (matches rbush). */
function intersects(a: Bounds, query: Bounds): boolean {
  return (
    a.x <= query.x + query.width &&
    a.x + a.width >= query.x &&
    a.y <= query.y + query.height &&
    a.y + a.height >= query.y
  );
}

function bruteForce(
  entries: ReadonlyArray<[string, Bounds]>,
  query: Bounds,
): string[] {
  return entries
    .filter(([, bounds]) => intersects(bounds, query))
    .map(([id]) => id)
    .sort();
}

describe('SpatialIndex invariants', () => {
  it.prop([arbEntries, arbBounds])(
    'search returns exactly the brute-force intersecting set after insert',
    (entries, query) => {
      const index = new SpatialIndex();
      for (const [id, bounds] of entries) index.insert(id, bounds);

      const got = index.search(query).sort();
      expect(got).toEqual(bruteForce(entries, query));
      expect(index.size).toBe(entries.length);
    },
  );

  it.prop([arbEntries, arbBounds])(
    'search matches brute-force after bulkLoad',
    (entries, query) => {
      const index = new SpatialIndex();
      index.bulkLoad(entries);

      const got = index.search(query).sort();
      expect(got).toEqual(bruteForce(entries, query));
    },
  );

  it.prop([arbEntries, fc.array(arbBounds, { maxLength: 40 }), arbBounds])(
    'search matches brute-force after a round of updates (no ghosts)',
    (entries, newBounds, query) => {
      const index = new SpatialIndex();
      for (const [id, bounds] of entries) index.insert(id, bounds);

      // Move each entry to a fresh AABB, tracking the latest position.
      const latest = new Map<string, Bounds>(entries);
      for (let i = 0; i < entries.length && i < newBounds.length; i++) {
        const [id] = entries[i]!;
        const nb = newBounds[i]!;
        index.update(id, nb);
        latest.set(id, nb);
      }

      const got = index.search(query).sort();
      expect(got).toEqual(bruteForce([...latest], query));
    },
  );

  it.prop([arbEntries, fc.array(fc.boolean(), { maxLength: 40 }), arbBounds])(
    'search matches brute-force after removing a subset',
    (entries, removeMask, query) => {
      const index = new SpatialIndex();
      for (const [id, bounds] of entries) index.insert(id, bounds);

      const remaining = new Map<string, Bounds>(entries);
      for (let i = 0; i < entries.length; i++) {
        if (removeMask[i]) {
          const [id] = entries[i]!;
          index.remove(id);
          remaining.delete(id);
        }
      }

      const got = index.search(query).sort();
      expect(got).toEqual(bruteForce([...remaining], query));
      expect(index.size).toBe(remaining.size);
    },
  );
});

it.prop(
  [
    fc.array(
      fc.record({
        id: fc.integer({ min: 0, max: 160 }),
        remove: fc.boolean(),
        bounds: arbBounds,
      }),
      { minLength: 1, maxLength: 200 },
    ),
    fc.array(arbBounds, { minLength: 1, maxLength: 20 }),
  ],
  { numRuns: 40 },
)(
  'batch reconciliation matches exact intersections for sparse and dense edits, removals and duplicate ids',
  (commands, queries) => {
    for (const stride of [1, commands.length]) {
      const model = new Map<string, Bounds>(
        Array.from({ length: 128 }, (_, i) => [
          String(i),
          { x: i * 10, y: 0, width: 10, height: 10 },
        ]),
      );
      const index = new SpatialIndex();
      index.bulkLoad(model);
      for (let start = 0; start < commands.length; start += stride) {
        const changes = new Map<string, Bounds | null>();
        for (const { id: key, remove, bounds } of commands.slice(
          start,
          start + stride,
        )) {
          const id = String(key);
          changes.set(id, remove ? null : bounds);
          if (remove) model.delete(id);
          else model.set(id, bounds);
        }
        index.updateMany(changes);
        expect(index.size).toBe(model.size);
        for (const query of queries)
          expect(index.search(query).sort()).toEqual(
            bruteForce([...model], query),
          );
        expect(
          index.search({ x: -1e6, y: -1e6, width: 2e6, height: 2e6 }).sort(),
        ).toEqual([...model.keys()].sort());
      }
    }
  },
);
