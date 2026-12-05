import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { compareIndices } from '../../src/crdt/FractionalIndex';
import { LayeredMap } from '../../src/collections/LayeredMap';

vi.mock('../../src/crdt/FractionalIndex', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/crdt/FractionalIndex')>();
  return { ...actual, compareIndices: vi.fn(actual.compareIndices) };
});

const comparisons = vi.mocked(compareIndices);
const CHILDREN = 4000;
/** Comparisons one binary-searched placement among CHILDREN may spend. */
const PLACEMENT_COMPARISONS = 2 * Math.ceil(Math.log2(CHILDREN)) + 4;

afterEach(() => vi.restoreAllMocks());

function rootWithChildren(count: number) {
  const graph = createStandaloneSceneGraph();
  const ids: string[] = [];
  graph.batchUpdate(() => {
    for (let index = 0; index < count; index += 1) {
      const node = createTestNode('rect');
      graph.addNode(node, null);
      ids.push(node.id);
    }
  });
  expect(graph.getChildIds(null)).toEqual(ids);
  return { graph, ids };
}

describe('committed child order after one change', () => {
  it('bounds committed child placement and layers the next single-node snapshot edit', () => {
    const { graph, ids } = rootWithChildren(CHILDREN);
    const moved = ids[CHILDREN - 1]!;
    graph.moveNode(moved, null, 0);
    const reads = vi.spyOn(Y.Map.prototype, 'get');
    comparisons.mockClear();

    try {
      const order = graph.getChildIds(null);

      expect(order).toEqual([moved, ...ids.slice(0, -1)]);
      // A re-sort re-read every child's `sys:index` and compared c·log c pairs.
      expect(reads.mock.calls.length).toBeLessThanOrEqual(4);
      expect(comparisons.mock.calls.length).toBeLessThanOrEqual(
        PLACEMENT_COMPARISONS,
      );
    } finally {
      reads.mockRestore();
    }

    // Child order and the full node snapshot have separate read caches.
    // After the move, materialize the still-cold snapshot before one edit.
    const before = graph.getAllNodes();
    const entriesBefore = [...before];
    graph.updateComponent(ids[7]!, 'transform', { x: 99 });

    const after = graph.getAllNodes();

    expect(after).toBeInstanceOf(LayeredMap);
    expect((after as LayeredMap<string, unknown>).changeCount).toBe(1);
    expect(after.get(ids[7]!)?.components.transform.x).toBe(99);
    expect([...after.keys()]).toEqual(ids);
    expect([...before]).toEqual(entriesBefore);
  });

  it('keeps the order reference-stable when an unrelated batch publishes', () => {
    const { graph, ids } = rootWithChildren(10);
    const before = graph.getChildIds(null);
    graph.updateComponent(ids[3]!, 'transform', { x: 42 });
    expect(graph.getChildIds(null)).toBe(before);
  });
});

describe('child order inside a transaction', () => {
  it('places each pending insert instead of re-sorting on every read', () => {
    const { graph, ids } = rootWithChildren(CHILDREN);
    const inserts = 40;
    comparisons.mockClear();
    let order: readonly string[] = [];
    graph.batchUpdate(() => {
      for (let index = 0; index < inserts; index += 1) {
        graph.addNode(createTestNode('rect'), null, index * 50);
        order = graph.getChildIds(null);
      }
    });

    expect(order).toHaveLength(CHILDREN + inserts);
    expect(graph.getChildIds(null)).toEqual(order);
    expect(order.filter((id) => ids.includes(id))).toEqual(ids);
    // Each read merges the one write made since the last read.
    expect(comparisons.mock.calls.length).toBeLessThanOrEqual(
      inserts * 2 * PLACEMENT_COMPARISONS,
    );
  });

  it('answers a repeated read without writes with the same array', () => {
    const { graph, ids } = rootWithChildren(20);
    graph.batchUpdate(() => {
      graph.moveNode(ids[0]!, null, 10);
      const first = graph.getChildIds(null);
      expect(graph.getChildIds(null)).toBe(first);
      expect(first[9]).toBe(ids[0]);
    });
  });
});

describe('sibling allocation inside a transaction', () => {
  it('never writes into the committed child order it seeds from', () => {
    const { graph, ids } = rootWithChildren(50);
    const committed = graph.getChildEntries(null);
    const snapshot = committed.map((entry) => ({ ...entry }));
    graph.batchUpdate(() => {
      graph.moveNode(ids[0]!, null, 25);
      graph.addNode(createTestNode('rect'), null, 3);
      graph.removeNode(ids[10]!);
    });
    expect(committed).toEqual(snapshot);
    expect(graph.getChildIds(null)).toHaveLength(50);
  });
});
