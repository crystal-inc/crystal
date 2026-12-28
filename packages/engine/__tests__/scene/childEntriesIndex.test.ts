import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '../../src/scene/LocalScene';
import { NodeIndex } from '../../src/scene/NodeIndex';
import { SceneShadow } from '../../src/scene/SceneShadow';

afterEach(() => vi.restoreAllMocks());

function parentWithChildren(count: number) {
  const graph = createStandaloneSceneGraph();
  const parent = createTestNode('frame');
  graph.addNode(parent);
  const childIds: string[] = [];
  graph.batchUpdate(() => {
    for (let index = 0; index < count; index += 1) {
      const child = createTestNode('rect');
      graph.addNode(child, parent.id);
      childIds.push(child.id);
    }
  });
  return { graph, parentId: parent.id, childIds };
}

describe('sorted child entries', () => {
  it('bounds pending changes while a cached parent goes unread', () => {
    const doc = new Y.Doc();
    const index = new NodeIndex(
      doc.getMap<Y.Map<unknown>>(),
      new SceneShadow(),
    );
    try {
      index.indexAdd('kept', 'frame');
      index.indexAdd('removed', 'frame');
      const before = index.sortedChildEntriesOf('frame');
      index.indexRemove('removed', 'frame');
      index.indexAdd('new', 'frame');
      for (let i = 0; i < 100; i++) {
        index.indexAdd(String(i), 'frame');
        index.indexRemove(String(i), 'frame');
      }
      expect(index['changedChildren'].get('frame')?.size).toBeLessThanOrEqual(
        8,
      );
      const reads = vi.spyOn(Y.Map.prototype, 'get');
      const after = index.sortedChildEntriesOf('frame');
      expect(reads).toHaveBeenCalledTimes(1);
      expect(after.map(({ id }) => id)).toEqual(['kept', 'new']);
      expect(after[0]).toBe(before[0]);
    } finally {
      index.dispose();
      doc.destroy();
    }
  });

  it('answers a repeated read from the sorted index without reading Y.Maps', () => {
    const { graph, parentId, childIds } = parentWithChildren(50);
    const first = graph.getChildEntries(parentId);
    const reads = vi.spyOn(Y.Map.prototype, 'get');

    const second = graph.getChildEntries(parentId);

    // The bulk serializer reads every parent's entries several times per
    // frame; per-child `sys:index` reads made that O(children) Yjs work each.
    expect(reads).not.toHaveBeenCalled();
    expect(second).toBe(first);
    expect(second.map(({ id }) => id)).toEqual(childIds);
    expect(graph.getChildIds(parentId)).toEqual(childIds);
  });

  it('carries the index each child is sorted by, and follows a reorder', () => {
    const { graph, parentId, childIds } = parentWithChildren(3);
    const before = graph.getChildEntries(parentId);
    const reversed = [...childIds].reverse();

    graph.reorderChildren(parentId, reversed);

    const after = graph.getChildEntries(parentId);
    expect(after).not.toBe(before);
    expect(after.map(({ id }) => id)).toEqual(reversed);
    expect(graph.getChildIds(parentId)).toEqual(reversed);
    const indices = after.map(({ index }) => index);
    expect([...indices].sort()).toEqual(indices);
  });
});

describe('effective child entries', () => {
  it('matches committed entries without an owner and excludes a hidden child for a new owner', () => {
    const { graph, parentId, childIds } = parentWithChildren(5);
    try {
      const scene = new LocalScene(graph);
      const entries = scene.getEffectiveChildEntries(parentId);
      expect(entries).toEqual(
        graph.getChildEntries(parentId).map(({ id, index }) => ({
          id,
          index,
          node: graph.getNode(id),
        })),
      );
      expect(entries.map(({ id }) => id)).toEqual(childIds);

      const preview = new LocalScene(graph);
      const [first, hidden, third, fourth, fifth] = childIds;
      preview.forOwner('preview').setHidden(hidden!, true);
      expect(
        preview.getEffectiveChildEntries(parentId).map(({ id }) => id),
      ).toEqual([first, third, fourth, fifth]);
      expect(graph.getChildIds(parentId)).toEqual(childIds);
    } finally {
      graph.destroy();
    }
  });
});
