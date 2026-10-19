import { NODE_TYPES } from '../../src/nodes/typeConfig/nodeDefinitions';
import type { NodeType } from '../../src/nodes/types';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { insertAtWorldPoint } from '../../src/operations/insertAtWorldPoint';

describe('insertAtWorldPoint', () => {
  const firstNames = {
    frame: 'Frame 1',
    group: 'Group 1',
    rect: 'Rectangle 1',
    ellipse: 'Ellipse 1',
    polygon: 'Polygon 1',
    star: 'Star 1',
    text: 'Text 1',
    line: 'Line 1',
    arrow: 'Arrow 1',
    image: 'Image 1',
    path: 'Path 1',
    slice: 'Slice 1',
    section: 'Section 1',
  } satisfies Record<NodeType, string>;

  it.each(NODE_TYPES)(
    'numbers a new %s through the same insertion path',
    (type) => {
      const graph = createStandaloneSceneGraph();
      const node = createNode(type);
      insertAtWorldPoint(graph, node, 0, 0);
      expect(graph.getNode(node.id)?.name).toBe(firstNames[type]);
    },
  );

  it('uses live renames, removals, and earlier insertions inside one transaction', () => {
    const graph = createStandaloneSceneGraph();
    const first = { ...createNode('frame'), name: 'Frame 1' };
    const last = { ...createNode('frame'), name: 'Frame 3' };
    graph.addNode(first);
    graph.addNode(last);
    graph.batchUpdate(() => {
      graph.updateNode(last.id, { name: 'Renamed' });
      const next = createNode('frame');
      insertAtWorldPoint(graph, next, 1000, 0);
      expect(graph.getNode(next.id)?.name).toBe('Frame 2');
      graph.removeNode(next.id);
      const reused = createNode('frame');
      insertAtWorldPoint(graph, reused, 2000, 0);
      expect(graph.getNode(reused.id)?.name).toBe('Frame 2');
      const following = createNode('frame');
      insertAtWorldPoint(graph, following, 3000, 0);
      expect(graph.getNode(following.id)?.name).toBe('Frame 3');
    });
  });

  it('preserves a name deliberately supplied by a caller', () => {
    const graph = createStandaloneSceneGraph();
    const node = { ...createNode('text'), name: 'Authored title' };
    insertAtWorldPoint(graph, node, 0, 0, { preserveName: true });
    expect(graph.getNode(node.id)?.name).toBe('Authored title');
  });

  it('numbers new elements after the highest current suffix and reuses a renamed highest number', () => {
    const graph = createStandaloneSceneGraph();
    const addFrame = () => {
      const node = createNode('frame');
      insertAtWorldPoint(graph, node, graph.getAllNodes().size * 1000, 0);
      return graph.getNode(node.id)!;
    };
    const first = addFrame();
    const second = addFrame();
    const third = addFrame();
    expect([first.name, second.name, third.name]).toEqual([
      'Frame 1',
      'Frame 2',
      'Frame 3',
    ]);
    graph.updateNode(third.id, { name: 'Renamed' });
    expect(addFrame().name).toBe('Frame 3');
    graph.updateNode(second.id, { name: 'Other' });
    expect(addFrame().name).toBe('Frame 4');
  });

  it('inserts at root when no frame exists at the point', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });

    const id = insertAtWorldPoint(graph, node, 100, 200);

    expect(id).toBe(node.id);
    expect(graph.getNode(node.id)).toBeDefined();
    expect(graph.getParent(node.id)).toBeNull();
    expect(node.components.transform.x).toBe(100);
    expect(node.components.transform.y).toBe(200);
  });

  it('parents into the frame containing the point and adjusts transform by parent offset', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 50, y: 60, width: 500, height: 500, rotation: 0 },
    });
    graph.addNode(frame);

    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const id = insertAtWorldPoint(graph, node, 100, 200);

    expect(id).toBe(node.id);
    expect(graph.getParent(node.id)?.id).toBe(frame.id);
    // World (100, 200) inside frame at (50, 60) → local (50, 140).
    expect(node.components.transform.x).toBe(50);
    expect(node.components.transform.y).toBe(140);
  });

  it('falls back to root when parentPredicate rejects the candidate frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    graph.addNode(frame);

    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    insertAtWorldPoint(graph, node, 100, 200, {
      parentPredicate: () => false,
    });

    expect(graph.getParent(node.id)).toBeNull();
    expect(node.components.transform.x).toBe(100);
    expect(node.components.transform.y).toBe(200);
  });

  it('passes the candidate frame node to parentPredicate for inspection', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    graph.addNode(frame);

    const seen: string[] = [];
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    insertAtWorldPoint(graph, node, 100, 200, {
      parentPredicate: (p) => {
        seen.push(p.id);
        return true;
      },
    });

    expect(seen).toEqual([frame.id]);
  });

  it('attaches transient _children to the inserted root with fresh ids', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 1, y: 1, width: 5, height: 5, rotation: 0 },
    });
    (parent as { _children?: unknown })._children = [child];

    insertAtWorldPoint(graph, parent, 0, 0);

    // A child is attached under parent, but with a fresh id — the input
    // `child` is a clone-source and stays untouched. Look it up via the
    // parent's children, not by the source id.
    const inserted = graph.getChildren(parent.id);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]!.id).not.toBe(child.id);
    expect(inserted[0]!.type).toBe('rect');
    expect(graph.getNode(parent.id)?.name).toBe('Frame 1');
    expect(inserted[0]?.name).toBe('Rectangle 1');
    expect(child.name).toBe('Rectangle');
    expect(inserted[0]!.components.transform).toMatchObject({
      x: 1,
      y: 1,
      width: 5,
      height: 5,
    });
    // The transient field on the input is cleaned up.
    expect((parent as { _children?: unknown })._children).toBeUndefined();
    // The source child wasn't added to the graph under its original id.
    expect(graph.getNode(child.id)).toBeUndefined();
  });

  it('skipTransientChildren option leaves _children untouched', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 1, y: 1, width: 5, height: 5, rotation: 0 },
    });
    (parent as { _children?: unknown })._children = [child];

    insertAtWorldPoint(graph, parent, 0, 0, { skipTransientChildren: true });

    expect(graph.getNode(child.id)).toBeUndefined();
    expect((parent as { _children?: unknown })._children).toEqual([child]);
  });

  it('attaches deeply nested transient _children recursively (each level cloned)', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const groupL1 = createNode('frame', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const groupL2 = createNode('frame', {
      transform: { x: 0, y: 0, width: 25, height: 25, rotation: 0 },
    });
    const leaf = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    (groupL2 as { _children?: unknown })._children = [leaf];
    (groupL1 as { _children?: unknown })._children = [groupL2];
    (root as { _children?: unknown })._children = [groupL1];

    insertAtWorldPoint(graph, root, 0, 0);

    // Root stays at its original id (caller-owned). Descendants are clones.
    expect(graph.getNode(root.id)).toBeDefined();
    const [insertedL1] = graph.getChildren(root.id);
    expect(insertedL1!.id).not.toBe(groupL1.id);
    expect(insertedL1!.type).toBe('frame');
    const [insertedL2] = graph.getChildren(insertedL1!.id);
    expect(insertedL2!.id).not.toBe(groupL2.id);
    const [insertedLeaf] = graph.getChildren(insertedL2!.id);
    expect(insertedLeaf!.id).not.toBe(leaf.id);
    expect(insertedLeaf!.type).toBe('rect');
    // Parent links chain through the clones.
    expect(graph.getParent(insertedL1!.id)?.id).toBe(root.id);
    expect(graph.getParent(insertedL2!.id)?.id).toBe(insertedL1!.id);
    expect(graph.getParent(insertedLeaf!.id)?.id).toBe(insertedL2!.id);
    // Source descendants stay out of the graph.
    expect(graph.getNode(groupL1.id)).toBeUndefined();
    expect(graph.getNode(groupL2.id)).toBeUndefined();
    expect(graph.getNode(leaf.id)).toBeUndefined();
  });

  it('clones the transient subtree per call — re-inserting the same source children does not crash on duplicate ids', () => {
    // This is the high-risk scenario Copilot flagged on PR #10: parser
    // output held in caller state (`pendingDrop.payload.tree`) can be
    // passed to insertAtWorldPoint more than once before the state clears
    // — a quick double-click on the placement overlay, an AI bridge
    // retry, etc. Without per-call cloning the second pass would call
    // `graph.addNode` with ids already present in the graph and crash.
    const graph = createStandaloneSceneGraph();
    const sharedChild = createNode('rect', {
      transform: { x: 1, y: 1, width: 5, height: 5, rotation: 0 },
    });

    const firstParent = createNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    (firstParent as { _children?: unknown })._children = [sharedChild];
    insertAtWorldPoint(graph, firstParent, 0, 0);

    const secondParent = createNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    (secondParent as { _children?: unknown })._children = [sharedChild];
    // World (1000, 1000) is well outside firstParent's (0,0)→(10,10) bounds,
    // so secondParent lands at root next to it.
    expect(() =>
      insertAtWorldPoint(graph, secondParent, 1000, 1000),
    ).not.toThrow();

    // Both inserts produced a distinct child under their respective parents.
    const a = graph.getChildren(firstParent.id);
    const b = graph.getChildren(secondParent.id);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0]!.id).not.toBe(b[0]!.id);
    expect(a[0]!.id).not.toBe(sharedChild.id);
    expect(b[0]!.id).not.toBe(sharedChild.id);
  });

  it('handles a node with no _children field at all (most common case)', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    // Sanity: no transient field.
    expect((node as { _children?: unknown })._children).toBeUndefined();

    expect(() => insertAtWorldPoint(graph, node, 5, 5)).not.toThrow();
    expect(graph.getNode(node.id)).toBeDefined();
  });

  it('handles an empty _children array gracefully', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    (node as { _children?: unknown })._children = [];

    expect(() => insertAtWorldPoint(graph, node, 5, 5)).not.toThrow();
    expect(graph.getNode(node.id)).toBeDefined();
    // Field should be cleaned up after the (empty) walk.
    expect((node as { _children?: unknown })._children).toBeUndefined();
  });

  it('parentPredicate is NOT called when no frame is found at the point', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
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
    const rect = createNode('rect', {
      transform: { x: 10, y: 10, width: 30, height: 30, rotation: 0 },
    });
    graph.addNode(rect);

    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    insertAtWorldPoint(graph, section, 0, 0);

    // The rect should now be a child of the section (absorbed).
    expect(graph.getParent(rect.id)?.id).toBe(section.id);
  });

  it('skipAbsorb option prevents section from absorbing siblings', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 10, y: 10, width: 30, height: 30, rotation: 0 },
    });
    graph.addNode(rect);

    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    insertAtWorldPoint(graph, section, 0, 0, { skipAbsorb: true });

    // Rect stays at root — not absorbed.
    expect(graph.getParent(rect.id)).toBeNull();
  });

  it('returns the inserted node id, matching node.id', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const id = insertAtWorldPoint(graph, node, 0, 0);
    expect(id).toBe(node.id);
  });
});
