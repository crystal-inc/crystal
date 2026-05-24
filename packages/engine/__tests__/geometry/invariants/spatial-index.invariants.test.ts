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
