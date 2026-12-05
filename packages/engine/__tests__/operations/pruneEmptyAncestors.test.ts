import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { pruneEmptyAncestors } from '../../src/operations/pruneEmptyAncestors';

describe('pruneEmptyAncestors', () => {
  it('keeps a group after deletion while a sibling remains and prunes it after reparenting the last child', () => {
    const graph = createStandaloneSceneGraph();
    const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const group = createNode('group', { transform });
    const deleted = createNode('rect', { transform });
    const moved = createNode('rect', { transform });
    graph.addNode(group, null);
    graph.addNode(deleted, group.id);
    graph.addNode(moved, group.id);

    graph.removeNode(deleted.id);
    expect(pruneEmptyAncestors(graph, group.id)).toEqual([]);
    expect(graph.getNode(group.id)).toBeDefined();
    expect(graph.getChildIds(group.id)).toEqual([moved.id]);

    graph.moveNode(moved.id, null);
    expect(pruneEmptyAncestors(graph, group.id)).toEqual([group.id]);
    expect(graph.getNode(group.id)).toBeUndefined();
    expect(graph.getNode(moved.id)?.parentId).toBeNull();
  });

  it('CASCADES through group→group→group when the deepest leaf is removed', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const middle = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const inner = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const leaf = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer, null);
    graph.addNode(middle, outer.id);
    graph.addNode(inner, middle.id);
    graph.addNode(leaf, inner.id);

    graph.removeNode(leaf.id);
    const removed = pruneEmptyAncestors(graph, inner.id);

    // inner emptied → removed → middle emptied → removed → outer emptied → removed.
    expect(new Set(removed)).toEqual(new Set([inner.id, middle.id, outer.id]));
    expect(graph.getNode(inner.id)).toBeUndefined();
    expect(graph.getNode(middle.id)).toBeUndefined();
    expect(graph.getNode(outer.id)).toBeUndefined();
  });

  it('stops the cascade at the first ancestor that still has children', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const inner = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const sibling = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }); // keeps `outer` non-empty
    const leaf = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer, null);
    graph.addNode(inner, outer.id);
    graph.addNode(sibling, outer.id);
    graph.addNode(leaf, inner.id);

    graph.removeNode(leaf.id);
    const removed = pruneEmptyAncestors(graph, inner.id);

    expect(removed).toEqual([inner.id]);
    expect(graph.getNode(inner.id)).toBeUndefined();
    expect(graph.getNode(outer.id)).toBeDefined(); // outer still holds `sibling`
    expect(graph.getNode(sibling.id)).toBeDefined();

    graph.removeNode(sibling.id);
    expect(pruneEmptyAncestors(graph, outer.id)).toEqual([outer.id]);
    expect(graph.getNode(outer.id)).toBeUndefined();
  });

  it('leaves empty frames and sections and treats absent ancestors as no-ops', () => {
    const graph = createStandaloneSceneGraph();
    expect(pruneEmptyAncestors(graph, null)).toEqual([]);
    expect(pruneEmptyAncestors(graph, 'ghost')).toEqual([]);

    const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    for (const type of ['frame', 'section'] as const) {
      const container = createNode(type, { transform });
      const child = createNode('rect', { transform });
      graph.addNode(container, null);
      graph.addNode(child, container.id);
      graph.removeNode(child.id);
      expect(pruneEmptyAncestors(graph, container.id), type).toEqual([]);
      expect(graph.getNode(container.id)).toBeDefined();
    }
  });

  it('CASCADES correctly mid-atomic (inside a coalescing batchUpdate)', () => {
    // The real web scenario: the removal AND the prune run inside ONE outer
    // transaction, so the `byParent` shadow index is stale until commit. The
    // prune must read LIVE child state — this locks that in.
    const graph = createStandaloneSceneGraph();
    const outer = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const inner = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const leaf = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(outer, null);
    graph.addNode(inner, outer.id);
    graph.addNode(leaf, inner.id);

    let removed: string[] = [];
    graph.batchUpdate(() => {
      graph.removeNode(leaf.id);
      removed = pruneEmptyAncestors(graph, inner.id);
    });

    expect(new Set(removed)).toEqual(new Set([inner.id, outer.id]));
    expect(graph.getNode(inner.id)).toBeUndefined();
    expect(graph.getNode(outer.id)).toBeUndefined();
  });
});
