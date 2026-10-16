import { describe, expect, it } from 'vitest';
import { orderedGeometryIds } from '../../../src/systems/sceneGeometry/readPlan';
import type { GeometryReadView } from '../../../src/systems/sceneGeometry/types';

/** `chains` independent parent chains, each `depth` nodes deep: c<chain>-<level>. */
function chainForest(chains: number, depth: number) {
  const parents = new Map<string, string | null>();
  for (let chain = 0; chain < chains; chain += 1)
    for (let level = 0; level < depth; level += 1)
      parents.set(
        `c${chain}-${level}`,
        level === 0 ? null : `c${chain}-${level - 1}`,
      );
  let parentReads = 0;
  const read: GeometryReadView = {
    getNode: () => undefined,
    getParentId(id) {
      parentReads += 1;
      return parents.get(id);
    },
    getChildIds: () => [],
    getRootIds: () => [],
  };
  return { read, ids: new Set(parents.keys()), reads: () => parentReads };
}

const levelOf = (id: string) => Number(id.split('-')[1]);

describe('orderedGeometryIds', () => {
  it('orders by depth, then by id, in both directions', () => {
    const { read, ids } = chainForest(3, 4);
    const compare = (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0;
    const topDown = orderedGeometryIds(read, ids, 'top-down', compare);
    expect(topDown).toEqual(
      [...ids].sort((a, b) => levelOf(a) - levelOf(b) || compare(a, b)),
    );
    expect(orderedGeometryIds(read, ids, 'bottom-up', compare)).toEqual(
      [...ids].sort((a, b) => levelOf(b) - levelOf(a) || compare(a, b)),
    );
  });

  it('reads each ancestor link once rather than once per comparison', () => {
    // Glaze-sized deep trees: the comparator used to walk to the root on every
    // comparison, O(n log n × depth) parent reads per stage and pass.
    const { read, ids, reads } = chainForest(40, 50);
    orderedGeometryIds(read, ids, 'bottom-up');
    expect(reads()).toBeLessThanOrEqual(ids.size);
  });
});
