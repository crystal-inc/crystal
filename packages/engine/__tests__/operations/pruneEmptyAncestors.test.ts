import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { pruneEmptyAncestors } from '../../src/operations/pruneEmptyAncestors';

describe('pruneEmptyAncestors', () => {
  it('removes a group whose last child was deleted', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(group, null);
    graph.addNode(child, group.id);

    graph.removeNode(child.id);
    const removed = pruneEmptyAncestors(graph, group.id);

    expect(removed).toEqual([group.id]);
    expect(graph.getNode(group.id)).toBeUndefined();
  });

  it('removes a group whose last child was reparented OUT', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(group, null);
    graph.addNode(child, group.id);

    graph.moveNode(child.id, null); // to root
    const removed = pruneEmptyAncestors(graph, group.id);

    expect(removed).toEqual([group.id]);
    expect(graph.getNode(group.id)).toBeUndefined();
    expect(graph.getNode(child.id)).toBeDefined(); // the child survives
  });

  it('CASCADES through group→group→group when the deepest leaf is removed', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const middle = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const inner = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const leaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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
    const outer = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const inner = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const sibling = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }); // keeps `outer` non-empty
    const leaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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
  });

  it('leaves a group that still holds other children', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(group, null);
    graph.addNode(a, group.id);
    graph.addNode(b, group.id);

    graph.removeNode(a.id);
    const removed = pruneEmptyAncestors(graph, group.id);

    expect(removed).toEqual([]);
    expect(graph.getNode(group.id)).toBeDefined();
  });

  it('never removes an empty FRAME (a frame may be empty)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(frame, null);
    graph.addNode(child, frame.id);

    graph.removeNode(child.id);
    const removed = pruneEmptyAncestors(graph, frame.id);

    expect(removed).toEqual([]);
    expect(graph.getNode(frame.id)).toBeDefined();
  });

  it('never removes an empty SECTION', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(section, null);
    graph.addNode(child, section.id);

    graph.removeNode(child.id);
    const removed = pruneEmptyAncestors(graph, section.id);

    expect(removed).toEqual([]);
    expect(graph.getNode(section.id)).toBeDefined();
  });

  it('returns [] for a null parent (root)', () => {
    const graph = createStandaloneSceneGraph();
    expect(pruneEmptyAncestors(graph, null)).toEqual([]);
  });

  it('returns [] when the parent no longer exists', () => {
    const graph = createStandaloneSceneGraph();
    expect(pruneEmptyAncestors(graph, 'ghost')).toEqual([]);
  });

  it('CASCADES correctly mid-atomic (inside a coalescing batchUpdate)', () => {
    // The real web scenario: the removal AND the prune run inside ONE outer
    // transaction, so the `byParent` shadow index is stale until commit. The
    // prune must read LIVE child state — this locks that in.
    const graph = createStandaloneSceneGraph();
    const outer = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const inner = createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const leaf = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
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
