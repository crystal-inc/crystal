import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { wrapInContainer } from '../../src/operations/wrapInContainer';

describe('wrapInContainer', () => {
  it('wraps two nodes in a new frame and preserves their absolute positions', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 100, y: 100, width: 50, height: 50 } });
    const b = createNode('rect', { transform: { x: 200, y: 100, width: 50, height: 50 } });
    graph.addNode(a);
    graph.addNode(b);

    const containerId = wrapInContainer(graph, { nodeIds: [a.id, b.id], type: 'frame' });
    const container = graph.getNode(containerId!)!;
    expect(container.type).toBe('frame');
    expect(graph.getChildIds(containerId!)).toContain(a.id);
    expect(graph.getChildIds(containerId!)).toContain(b.id);

    const aNew = graph.getNode(a.id)!;
    expect(aNew.components.transform.x + container.components.transform.x).toBe(100);
  });

  it('also works for type="section"', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 100, y: 100, width: 50, height: 50 } });
    graph.addNode(a);

    const containerId = wrapInContainer(graph, { nodeIds: [a.id], type: 'section' });
    expect(graph.getNode(containerId!)!.type).toBe('section');
  });

  it('returns null for empty nodeIds', () => {
    const graph = createStandaloneSceneGraph();
    const result = wrapInContainer(graph, { nodeIds: [], type: 'frame' });
    expect(result).toBeNull();
  });

  it('preserves section default fill when wrapping (does not override)', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    graph.addNode(a);

    const sectionId = wrapInContainer(graph, { nodeIds: [a.id], type: 'section' });
    const section = graph.getNode(sectionId!)!;
    // Section's default fill must survive wrap (frame clears, section keeps).
    expect(section.components.fills?.fills).toHaveLength(1);
    expect(section.components.fills?.fills[0]?.paint.type).toBe('solid');
  });

  it('clears default fills when wrapping into a frame (preserves existing wrap behavior)', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    graph.addNode(a);

    const frameId = wrapInContainer(graph, { nodeIds: [a.id], type: 'frame' });
    const frame = graph.getNode(frameId!)!;
    expect(frame.components.fills?.fills).toEqual([]);
  });

  it('aborts (returns null) when nodes come from different parents', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 500, height: 500 } });
    const rootRect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    const childRect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    graph.addNode(frame);
    graph.addNode(rootRect);
    graph.addNode(childRect, frame.id);

    const result = wrapInContainer(graph, { nodeIds: [rootRect.id, childRect.id], type: 'frame' });
    expect(result).toBeNull();
    // Both nodes remain at their original parents
    expect(graph.getNode(rootRect.id)!.parentId).toBeNull();
    expect(graph.getNode(childRect.id)!.parentId).toBe(frame.id);
  });

  it('aborts (returns null) when any node fails canAcceptChild', () => {
    const graph = createStandaloneSceneGraph();
    const slice = createNode('slice', { transform: { x: 0, y: 0, width: 10, height: 10 } });
    graph.addNode(slice);
    // slice is rootOnly — cannot be a child of a frame wrapper
    const result = wrapInContainer(graph, { nodeIds: [slice.id], type: 'frame' });
    expect(result).toBeNull();
    // graph is unchanged — slice still at root, no wrapper exists
    expect(graph.getNode(slice.id)?.parentId).toBeNull();
  });
});
