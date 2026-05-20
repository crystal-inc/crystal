import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { insertAtWorldPoint } from '../../src/operations/insertAtWorldPoint';

describe('insertAtWorldPoint', () => {
  it('inserts at root when no frame exists at the point', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });

    const id = insertAtWorldPoint(graph, node, 100, 200);

    expect(id).toBe(node.id);
    expect(graph.getNode(node.id)).toBeDefined();
    expect(graph.getParent(node.id)).toBeNull();
    expect(node.components.transform.x).toBe(100);
    expect(node.components.transform.y).toBe(200);
  });

  it('parents into the frame containing the point and adjusts transform by parent offset', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 50, y: 60, width: 500, height: 500 } });
    graph.addNode(frame);

    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    const id = insertAtWorldPoint(graph, node, 100, 200);

    expect(id).toBe(node.id);
    expect(graph.getParent(node.id)?.id).toBe(frame.id);
    // World (100, 200) inside frame at (50, 60) → local (50, 140).
    expect(node.components.transform.x).toBe(50);
    expect(node.components.transform.y).toBe(140);
  });

  it('falls back to root when parentPredicate rejects the candidate frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 500, height: 500 } });
    graph.addNode(frame);

    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    insertAtWorldPoint(graph, node, 100, 200, {
      parentPredicate: () => false,
    });

    expect(graph.getParent(node.id)).toBeNull();
    expect(node.components.transform.x).toBe(100);
    expect(node.components.transform.y).toBe(200);
  });

  it('passes the candidate frame node to parentPredicate for inspection', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 500, height: 500 } });
    graph.addNode(frame);

    const seen: string[] = [];
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    insertAtWorldPoint(graph, node, 100, 200, {
      parentPredicate: (p) => {
        seen.push(p.id);
        return true;
      },
    });

    expect(seen).toEqual([frame.id]);
  });

  it('attaches transient _children to the inserted root', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    const child = createNode('rect', { transform: { x: 1, y: 1, width: 5, height: 5 } });
    (parent as { _children?: unknown })._children = [child];

    insertAtWorldPoint(graph, parent, 0, 0);

    expect(graph.getNode(child.id)).toBeDefined();
    expect(graph.getParent(child.id)?.id).toBe(parent.id);
    // Transient field should be cleaned up.
    expect((parent as { _children?: unknown })._children).toBeUndefined();
  });

  it('skipTransientChildren option leaves _children untouched', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    const child = createNode('rect', { transform: { x: 1, y: 1, width: 5, height: 5 } });
    (parent as { _children?: unknown })._children = [child];

    insertAtWorldPoint(graph, parent, 0, 0, { skipTransientChildren: true });

    expect(graph.getNode(child.id)).toBeUndefined();
    expect((parent as { _children?: unknown })._children).toEqual([child]);
  });

  it('attaches deeply nested transient _children recursively', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    const groupL1 = createNode('frame', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    const groupL2 = createNode('frame', { transform: { x: 0, y: 0, width: 25, height: 25 } });
    const leaf = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    (groupL2 as { _children?: unknown })._children = [leaf];
    (groupL1 as { _children?: unknown })._children = [groupL2];
    (root as { _children?: unknown })._children = [groupL1];

    insertAtWorldPoint(graph, root, 0, 0);

    // All four nodes should be in the graph, parent links chained correctly.
    expect(graph.getNode(root.id)).toBeDefined();
    expect(graph.getNode(groupL1.id)).toBeDefined();
    expect(graph.getNode(groupL2.id)).toBeDefined();
    expect(graph.getNode(leaf.id)).toBeDefined();
    expect(graph.getParent(groupL1.id)?.id).toBe(root.id);
    expect(graph.getParent(groupL2.id)?.id).toBe(groupL1.id);
    expect(graph.getParent(leaf.id)?.id).toBe(groupL2.id);
  });

  it('handles a node with no _children field at all (most common case)', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    // Sanity: no transient field.
    expect((node as { _children?: unknown })._children).toBeUndefined();

    expect(() => insertAtWorldPoint(graph, node, 5, 5)).not.toThrow();
    expect(graph.getNode(node.id)).toBeDefined();
  });

  it('handles an empty _children array gracefully', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    (node as { _children?: unknown })._children = [];

    expect(() => insertAtWorldPoint(graph, node, 5, 5)).not.toThrow();
    expect(graph.getNode(node.id)).toBeDefined();
    // Field should be cleaned up after the (empty) walk.
    expect((node as { _children?: unknown })._children).toBeUndefined();
  });

  it('parentPredicate is NOT called when no frame is found at the point', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    let predicateCalled = false;
    insertAtWorldPoint(graph, node, 999, 999, {
      parentPredicate: () => {
        predicateCalled = true;
        return true;
      },
    });
    expect(predicateCalled).toBe(false);
    expect(graph.getParent(node.id)).toBeNull();
  });

  it('section auto-absorbs overlapping siblings after place (default behavior)', () => {
    const graph = createStandaloneSceneGraph();
    // Pre-existing rect at root that overlaps the upcoming section.
    const rect = createNode('rect', { transform: { x: 10, y: 10, width: 30, height: 30 } });
    graph.addNode(rect);

    const section = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    insertAtWorldPoint(graph, section, 0, 0);

    // The rect should now be a child of the section (absorbed).
    expect(graph.getParent(rect.id)?.id).toBe(section.id);
  });

  it('skipAbsorb option prevents section from absorbing siblings', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 10, y: 10, width: 30, height: 30 } });
    graph.addNode(rect);

    const section = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    insertAtWorldPoint(graph, section, 0, 0, { skipAbsorb: true });

    // Rect stays at root — not absorbed.
    expect(graph.getParent(rect.id)).toBeNull();
  });

  it('returns the inserted node id, matching node.id', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    const id = insertAtWorldPoint(graph, node, 0, 0);
    expect(id).toBe(node.id);
  });
});
