import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  insertionPointAfter,
  insertionPointsAfter,
} from '../../src/operations/insertionPointAfter';

function seed() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'p' });
  for (const id of ['a', 'b', 'c']) {
    graph.addNode({ ...createTestNode('rect'), id }, 'p');
  }
  return graph;
}

/** Write one new node per planned point, in plan order, and read the result. */
function insertAll(
  graph: ReturnType<typeof seed>,
  anchors: readonly string[],
): string[] {
  const points = insertionPointsAfter(graph, anchors);
  graph.batchUpdate(() => {
    points.forEach((point, i) => {
      graph.addNode(
        { ...createTestNode('rect'), id: `new-${anchors[i]}-${i}` },
        point!.parentId,
        point!.index,
      );
    });
  });
  return [...graph.getChildIds('p')];
}

describe('insertionPointsAfter', () => {
  it('puts one new node directly after its anchor', () => {
    const graph = seed();
    expect(insertionPointAfter(graph, 'b')).toEqual({
      parentId: 'p',
      index: 2,
    });
    expect(insertAll(graph, ['b'])).toEqual(['a', 'b', 'new-b-0', 'c']);
  });

  it('keeps each node right after its own anchor whatever the plan order', () => {
    const graph = seed();
    expect(insertAll(graph, ['c', 'a'])).toEqual([
      'a',
      'new-a-1',
      'b',
      'c',
      'new-c-0',
    ]);
  });

  it('keeps several nodes on one anchor in their given order', () => {
    const graph = seed();
    expect(insertAll(graph, ['a', 'a'])).toEqual([
      'a',
      'new-a-0',
      'new-a-1',
      'b',
      'c',
    ]);
  });

  it('has no point for a missing anchor', () => {
    expect(insertionPointAfter(seed(), 'missing')).toBeNull();
  });

  it("reads each parent's child order once, however many copies it plans", () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('frame'), id: 'p' });
    const ids = Array.from({ length: 300 }, (_, i) => `n${i}`);
    graph.batchUpdate(() => {
      for (const id of ids)
        graph.addNode({ ...createTestNode('rect'), id }, 'p');
    });
    let childReads = 0;
    const counted = {
      getNodeLive: (id: string) => graph.getNodeLive(id),
      getChildIds: (parentId: string | null) => {
        childReads += 1;
        return graph.getChildIds(parentId);
      },
    };
    // Planned in reverse: every copy still lands right after its own anchor.
    const anchors = [...ids].reverse();
    const points = insertionPointsAfter(counted, anchors);
    expect(childReads).toBe(1);
    graph.batchUpdate(() => {
      points.forEach((point, i) => {
        graph.addNode(
          { ...createTestNode('rect'), id: `copy-${anchors[i]}` },
          point!.parentId,
          point!.index,
        );
      });
    });
    expect([...graph.getChildIds('p')]).toEqual(
      ids.flatMap((id) => [id, `copy-${id}`]),
    );
  });
});
