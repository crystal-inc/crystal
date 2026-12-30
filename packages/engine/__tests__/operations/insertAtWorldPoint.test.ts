import { NODE_TYPES } from '../../src/nodes/typeConfig/nodeDefinitions';
import type { BaseNode, NodeType } from '../../src/nodes/types';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  createImageNode,
  createInstanceNode,
  createNode,
} from '../../src/nodes/factory';
import { getWorldTransform } from '../../src/geometry/worldTransform';
import { insertAtWorldPoint } from '../../src/operations/insertAtWorldPoint';
import { parseSvg } from '../../src/svg-import';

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

  it('keeps the first automatic numbering independent for every node type on one page', () => {
    const graph = createStandaloneSceneGraph();
    const inserted = NODE_TYPES.map((type, index) => {
      const node = createNode(type);
      insertAtWorldPoint(graph, node, index * 1000, 0);
      return [type, graph.getNode(node.id)?.name];
    });
    expect(Object.fromEntries(inserted)).toEqual(firstNames);
  });

  it('writes a tree of layers once, in the order it was read', async () => {
    const graph = createStandaloneSceneGraph();
    const { tree } = await parseSvg(
      `<svg viewBox="0 0 100 100"><g>${'<rect width="4" height="4"/>'.repeat(3)}</g>${'<circle r="4"/>'.repeat(20)}</svg>`,
    );
    const drawn = (tree as unknown as { _children: BaseNode[] })._children.map(
      ({ type }) => type,
    );
    let changes = 0;
    graph.subscribeAll(() => changes++);

    insertAtWorldPoint(graph, tree, 0, 0);

    expect(changes).toBe(1);
    expect(graph.getChildren(tree.id).map(({ type }) => type)).toEqual(drawn);
  });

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

  it('inserts a plain node at root without consulting a parent predicate', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });

    let predicateCalled = false;
    const id = insertAtWorldPoint(graph, node, 100, 200, {
      parentPredicate: () => {
        predicateCalled = true;
        return true;
      },
    });

    expect(predicateCalled).toBe(false);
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

  it('inserts into a nested frame up to the exact boundary of its rotated parent clip', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      transform: { x: 100, y: 100, width: 200, height: 200, rotation: 90 },
      children: { clipContent: true },
    });
    const inner = createNode('frame', {
      transform: { x: 180, y: 50, width: 50, height: 100, rotation: 0 },
    });
    graph.addNode(outer);
    graph.addNode(inner, outer.id);

    const boundary = createNode('rect');
    const clipped = createNode('rect');
    insertAtWorldPoint(graph, boundary, 225, 300);
    insertAtWorldPoint(graph, clipped, 225, 301);

    expect(graph.getParent(boundary.id)?.id).toBe(inner.id);
    expect(graph.getParent(clipped.id)).toBeNull();
  });

  it('keeps the border of a nested rotated frame inside the insertion target', () => {
    const graph = createStandaloneSceneGraph();
    const frame = (rotation: number) =>
      createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation },
        children: { clipContent: false },
      });
    const outer = frame(-170);
    const middle = frame(-155);
    const inner = frame(325);
    graph.addNode(outer);
    graph.addNode(middle, outer.id);
    graph.addNode(inner, middle.id);

    const interior = insertAtWorldPoint(
      graph,
      createNode('rect'),
      99.999999,
      50,
    );
    const edge = insertAtWorldPoint(graph, createNode('rect'), 100, 50);
    const corner = insertAtWorldPoint(graph, createNode('rect'), 100, 100);
    const exterior = insertAtWorldPoint(
      graph,
      createNode('rect'),
      100.000001,
      50,
    );

    expect(graph.getParent(interior)?.id).toBe(inner.id);
    expect(graph.getParent(edge)?.id).toBe(inner.id);
    expect(graph.getParent(corner)?.id).toBe(inner.id);
    expect(graph.getParent(exterior)?.id).toBe(middle.id);
  });

  it('passes the candidate frame to the predicate and falls back to root when rejected', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    graph.addNode(frame);

    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const seen: string[] = [];
    insertAtWorldPoint(graph, node, 100, 200, {
      parentPredicate: (candidate) => {
        seen.push(candidate.id);
        return false;
      },
    });

    expect(seen).toEqual([frame.id]);
    expect(graph.getParent(node.id)).toBeNull();
    expect(node.components.transform.x).toBe(100);
    expect(node.components.transform.y).toBe(200);

    const accepted = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const acceptedCandidates: string[] = [];
    insertAtWorldPoint(graph, accepted, 100, 200, {
      parentPredicate: (candidate) => {
        acceptedCandidates.push(candidate.id);
        return true;
      },
    });
    expect(acceptedCandidates).toEqual([frame.id]);
    expect(graph.getParent(accepted.id)?.id).toBe(frame.id);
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

  it('clones the transient subtree per call: re-inserting the same source children does not crash on duplicate ids', () => {
    // This is the high-risk scenario Copilot flagged on PR #10: parser
    // output held in caller state (`pendingDrop.payload.tree`) can be
    // passed to insertAtWorldPoint more than once before the state clears;
    // a quick double-click on the placement overlay, an AI bridge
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

    const inserted = graph.getChildren(firstParent.id);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]!.id).not.toBe(sharedChild.id);
    expect(inserted[0]!.type).toBe('rect');
    expect(graph.getNode(firstParent.id)?.name).toBe('Frame 1');
    expect(inserted[0]?.name).toBe('Rectangle 1');
    expect(sharedChild.name).toBe('Rectangle');
    expect(inserted[0]!.components.transform).toMatchObject({
      x: 1,
      y: 1,
      width: 5,
      height: 5,
    });
    expect((firstParent as { _children?: unknown })._children).toBeUndefined();
    expect(graph.getNode(sharedChild.id)).toBeUndefined();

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

    // Rect stays at root, not absorbed.
    expect(graph.getParent(rect.id)).toBeNull();
  });

  describe('uses the canvas insertion rule', () => {
    const image = () => createImageNode('blob:a', 40, 20, 50, 50, 40);

    it('never drops an image inside a component instance', () => {
      const graph = createStandaloneSceneGraph();
      const instance = createInstanceNode({
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        componentSetId: 'set',
        variantId: 'variant',
      });
      graph.addNode(instance);

      const node = image();
      insertAtWorldPoint(graph, node, 30, 40);

      expect(graph.getParent(node.id)).toBeNull();
    });

    it('never pastes into a locked frame, as drawing there would not', () => {
      const graph = createStandaloneSceneGraph();
      const outer = createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
      });
      graph.addNode(outer);
      const locked = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      locked.components.appearance = {
        ...locked.components.appearance,
        locked: true,
      };
      graph.addNode(locked, outer.id);

      const node = image();
      insertAtWorldPoint(graph, node, 30, 40);

      expect(graph.getParent(node.id)?.id).toBe(outer.id);
    });

    it('lands a drop on a rotated frame under the cursor in its local space', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame', {
        transform: { x: 100, y: 100, width: 200, height: 200, rotation: 45 },
      });
      graph.addNode(frame);

      // Off the frame's centre, where adding the parent offset goes wrong.
      // The graph stores whole-pixel local positions, hence the 0.5 slack.
      const cursor = { x: 240, y: 200 };
      const node = createImageNode('blob:a', 40, 20, cursor.x, cursor.y, 40);
      const { x, y } = node.components.transform;
      insertAtWorldPoint(graph, node, x, y);

      expect(graph.getParent(node.id)?.id).toBe(frame.id);
      const world = getWorldTransform(graph, node.id);
      const { width, height } = node.components.transform;
      expect(world.x + width / 2).toBeCloseTo(cursor.x, 0);
      expect(world.y + height / 2).toBeCloseTo(cursor.y, 0);
    });
  });
});
