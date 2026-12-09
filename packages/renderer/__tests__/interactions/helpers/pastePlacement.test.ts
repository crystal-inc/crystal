import { createTestNode } from '@repo/engine/testing';
import { describe, expect, it } from 'vitest';
import {
  PASTE_OFFSET,
  pastedPosition,
  resolvePasteTarget,
} from '../../../src/interactions/helpers/pastePlacement';

describe('pastedPosition', () => {
  it('nudges a paste by the paste offset on both axes', () => {
    expect(pastedPosition({ x: 100, y: 50 })).toEqual({
      x: 100 + PASTE_OFFSET,
      y: 50 + PASTE_OFFSET,
    });
  });
});

it('finds the last selected sibling with at most one pass over the stacking order', () => {
  const ids = Array.from({ length: 1_000 }, (_, index) => 'node-' + index);
  const node = createTestNode('rect');
  let reads = 0;
  const order = new Proxy(ids, {
    get(array, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
      return Reflect.get(array, key, receiver);
    },
  });
  const graph = {
    getNode: (id: string) => ({ ...node, id }),
    getChildIds: () => order,
  };
  expect(
    resolvePasteTarget(graph, ids.slice(0, 500).reverse(), new Set()),
  ).toEqual({
    kind: 'after',
    anchorId: 'node-499',
  });
  expect(reads).toBeLessThanOrEqual(ids.length);
});
