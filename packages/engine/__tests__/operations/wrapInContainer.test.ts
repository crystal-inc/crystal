import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { wrapInContainer } from '../../src/operations/wrapInContainer';
import { getWorldTransform } from '../../src/geometry';

describe('wrapInContainer', () => {
  it('wraps two nodes in a new frame and preserves their absolute positions', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 100, y: 100, width: 50, height: 50, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 200, y: 100, width: 50, height: 50, rotation: 0 } });
    graph.addNode(a);
    graph.addNode(b);

    const containerId = wrapInContainer(graph, [a.id, b.id], 'frame');
    const container = graph.getNode(containerId!)!;
    expect(container.type).toBe('frame');
    expect(graph.getChildIds(containerId!)).toContain(a.id);
    expect(graph.getChildIds(containerId!)).toContain(b.id);

    const aNew = graph.getNode(a.id)!;
    expect(aNew.components.transform.x + container.components.transform.x).toBe(100);
  });

  it('also works for type="section"', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 100, y: 100, width: 50, height: 50, rotation: 0 } });
    graph.addNode(a);

    const containerId = wrapInContainer(graph, [a.id], 'section');
    expect(graph.getNode(containerId!)!.type).toBe('section');
  });

  it('returns null for empty nodeIds', () => {
    const graph = createStandaloneSceneGraph();
    const result = wrapInContainer(graph, [], 'frame');
    expect(result).toBeNull();
  });

  it('preserves section default fill when wrapping (does not override)', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    graph.addNode(a);

    const sectionId = wrapInContainer(graph, [a.id], 'section');
    const section = graph.getNode(sectionId!)!;
    // Section's default fill must survive wrap (frame clears, section keeps).
    expect(section.components.fills?.fills).toHaveLength(1);
    expect(section.components.fills?.fills[0]?.paint.type).toBe('solid');
  });

  it('clears default fills when wrapping into a frame (preserves existing wrap behavior)', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    graph.addNode(a);

    const frameId = wrapInContainer(graph, [a.id], 'frame');
    const frame = graph.getNode(frameId!)!;
    expect(frame.components.fills?.fills).toEqual([]);
  });

  it('keeps a group boxless when wrapping existing nodes', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(a);

    const groupId = wrapInContainer(graph, [a.id], 'group');
    const group = graph.getNode(groupId!)!;
    expect(group.components.fills).toBeUndefined();
  });

  // ── Same-parent regression guard (behavior byte-identical to pre-cross-parent) ──

  it('wraps a same-parent (non-root) selection under that shared parent, positions preserved', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 10, y: 10, width: 300, height: 300, rotation: 0 } });
    graph.addNode(frame);
    // Two siblings inside the frame.
    const a = createNode('rect', { transform: { x: 5, y: 5, width: 50, height: 50, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 100, y: 5, width: 50, height: 50, rotation: 0 } });
    graph.addNode(a, frame.id);
    graph.addNode(b, frame.id);

    const worldA = getWorldTransform(graph, a.id);
    const worldB = getWorldTransform(graph, b.id);

    const groupId = wrapInContainer(graph, [a.id, b.id], 'group');
    expect(groupId).not.toBeNull();

    // The wrapper's common ancestor IS the shared parent frame (not root).
    expect(graph.getNode(groupId!)!.parentId).toBe(frame.id);
    expect(graph.getChildIds(groupId!)).toEqual(expect.arrayContaining([a.id, b.id]));

    // On-screen positions unchanged.
    expect(getWorldTransform(graph, a.id)).toMatchObject({ x: worldA.x, y: worldA.y });
    expect(getWorldTransform(graph, b.id)).toMatchObject({ x: worldB.x, y: worldB.y });
  });

  // ── Cross-parent wrapping (the feature) ──

  it('wraps two nodes in DIFFERENT frames into a group at the common ancestor (root), positions preserved', () => {
    const graph = createStandaloneSceneGraph();
    const frameA = createNode('frame', { transform: { x: 10, y: 10, width: 200, height: 200, rotation: 0 } });
    const frameB = createNode('frame', { transform: { x: 300, y: 10, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frameA);
    graph.addNode(frameB);
    const a = createNode('rect', { transform: { x: 5, y: 5, width: 50, height: 50, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 5, y: 5, width: 50, height: 50, rotation: 0 } });
    graph.addNode(a, frameA.id); // world (15,15)
    graph.addNode(b, frameB.id); // world (305,15)

    const worldA = getWorldTransform(graph, a.id);
    const worldB = getWorldTransform(graph, b.id);

    const groupId = wrapInContainer(graph, [a.id, b.id], 'group');
    expect(groupId).not.toBeNull();

    const group = graph.getNode(groupId!)!;
    expect(group.type).toBe('group');
    // Common ancestor of two disjoint subtrees is the document root.
    expect(group.parentId).toBeNull();
    expect(graph.getRootIds()).toContain(groupId!);
    expect(graph.getChildIds(groupId!)).toEqual(expect.arrayContaining([a.id, b.id]));

    // Both pulled out of their original frames into the group, world unchanged.
    expect(getWorldTransform(graph, a.id)).toMatchObject({ x: worldA.x, y: worldA.y });
    expect(getWorldTransform(graph, b.id)).toMatchObject({ x: worldB.x, y: worldB.y });
  });

  it('prunes old groups emptied by a cross-parent wrap', () => {
    const graph = createStandaloneSceneGraph();
    const groupA = createNode('group', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    const groupB = createNode('group', { transform: { x: 100, y: 10, width: 50, height: 50, rotation: 0 } });
    graph.addNode(groupA);
    graph.addNode(groupB);
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 } });
    graph.addNode(a, groupA.id);
    graph.addNode(b, groupB.id);

    const wrapperId = wrapInContainer(graph, [a.id, b.id], 'frame');

    expect(wrapperId).not.toBeNull();
    expect(graph.getNode(groupA.id)).toBeUndefined();
    expect(graph.getNode(groupB.id)).toBeUndefined();
    expect(graph.getChildIds(wrapperId!)).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  it('wraps a root node + a node inside a frame into a new frame at root, world preserved', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    const rootRect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
    const innerRect = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 } });
    graph.addNode(rootRect); // world (0,0)
    graph.addNode(innerRect, frame.id); // world (110,10)

    const worldRoot = getWorldTransform(graph, rootRect.id);
    const worldInner = getWorldTransform(graph, innerRect.id);

    const frameId = wrapInContainer(graph, [rootRect.id, innerRect.id], 'frame');
    expect(frameId).not.toBeNull();

    const wrapper = graph.getNode(frameId!)!;
    expect(wrapper.parentId).toBeNull();
    expect(graph.getChildIds(frameId!)).toEqual(
      expect.arrayContaining([rootRect.id, innerRect.id]),
    );

    expect(getWorldTransform(graph, rootRect.id)).toMatchObject({ x: worldRoot.x, y: worldRoot.y });
    expect(getWorldTransform(graph, innerRect.id)).toMatchObject({ x: worldInner.x, y: worldInner.y });
  });

  it('places a SECTION wrapper at root when the common ancestor is a non-section frame (allowedParentTypes)', () => {
    const graph = createStandaloneSceneGraph();
    // A plain frame at root holding two rects.
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 } });
    graph.addNode(frame);
    const a = createNode('rect', { transform: { x: 5, y: 5, width: 50, height: 50, rotation: 0 } });
    const b = createNode('rect', { transform: { x: 100, y: 5, width: 50, height: 50, rotation: 0 } });
    graph.addNode(a, frame.id);
    graph.addNode(b, frame.id);

    const worldA = getWorldTransform(graph, a.id);
    const worldB = getWorldTransform(graph, b.id);

    const sectionId = wrapInContainer(graph, [a.id, b.id], 'section');
    expect(sectionId).not.toBeNull();

    const section = graph.getNode(sectionId!)!;
    expect(section.type).toBe('section');
    // section.allowedParentTypes = ['section']; the common-ancestor frame rejects
    // it, so the placement walks up to the root (root always accepts).
    expect(section.parentId).toBeNull();
    expect(graph.getRootIds()).toContain(sectionId!);
    // Both rects pulled out of the frame into the section, world preserved.
    expect(graph.getChildIds(sectionId!)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(getWorldTransform(graph, a.id)).toMatchObject({ x: worldA.x, y: worldA.y });
    expect(getWorldTransform(graph, b.id)).toMatchObject({ x: worldB.x, y: worldB.y });
  });

  it('aborts (returns null) when any node fails canAcceptChild', () => {
    const graph = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    graph.addNode(slice);
    // slice is rootOnly — cannot be a child of a frame wrapper
    const result = wrapInContainer(graph, [slice.id], 'frame');
    expect(result).toBeNull();
    // graph is unchanged — slice still at root, no wrapper exists
    expect(graph.getNode(slice.id)?.parentId).toBeNull();
  });

  it('aborts (returns null) when a rootOnly slice is part of a cross-parent selection', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    const inner = createNode('rect', { transform: { x: 5, y: 5, width: 50, height: 50, rotation: 0 } });
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    graph.addNode(inner, frame.id);
    graph.addNode(slice);

    const result = wrapInContainer(graph, [inner.id, slice.id], 'frame');
    expect(result).toBeNull();
    // Nothing moved — the whole op aborts atomically.
    expect(graph.getNode(inner.id)!.parentId).toBe(frame.id);
    expect(graph.getNode(slice.id)!.parentId).toBeNull();
  });
});
