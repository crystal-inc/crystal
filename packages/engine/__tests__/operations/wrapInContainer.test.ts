import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { wrapInContainer } from '../../src/operations/wrapInContainer';

describe('wrapInContainer', () => {
  it('wraps two nodes in a new frame and preserves their absolute positions', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { x: 100, y: 100, width: 50, height: 50 });
    const b = createNode('rect', { x: 200, y: 100, width: 50, height: 50 });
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
    const a = createNode('rect', { x: 100, y: 100, width: 50, height: 50 });
    graph.addNode(a);

    const containerId = wrapInContainer(graph, [a.id], 'section');
    expect(graph.getNode(containerId!)!.type).toBe('section');
  });

  it('returns null for empty nodeIds', () => {
    const graph = createStandaloneSceneGraph();
    const result = wrapInContainer(graph, [], 'frame');
    expect(result).toBeNull();
  });
});
