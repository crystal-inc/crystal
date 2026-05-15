import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { unwrapContainer } from '../../src/operations/unwrapContainer';

describe('unwrapContainer', () => {
  it('moves children up to the container parent, preserves absolute positions, then removes the container', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', { x: 0, y: 0, width: 500, height: 500 });
    const container = createNode('section', { x: 100, y: 100, width: 200, height: 200 });
    const child = createNode('rect', { x: 50, y: 50, width: 20, height: 20 });
    graph.addNode(outer);
    graph.addNode(container, outer.id);
    graph.addNode(child, container.id);

    const result = unwrapContainer(graph, container.id);

    expect(result).toBe(true);
    expect(graph.getNode(container.id)).toBeUndefined();
    const newChild = graph.getNode(child.id)!;
    expect(newChild.parentId).toBe(outer.id);
    expect(newChild.components.transform.x).toBe(150);
    expect(newChild.components.transform.y).toBe(150);
  });

  it('works at document root (container.parentId === null)', () => {
    const graph = createStandaloneSceneGraph();
    const container = createNode('section', { x: 50, y: 50, width: 100, height: 100 });
    const child = createNode('rect', { x: 10, y: 10, width: 20, height: 20 });
    graph.addNode(container);
    graph.addNode(child, container.id);

    const result = unwrapContainer(graph, container.id);

    expect(result).toBe(true);
    const newChild = graph.getNode(child.id)!;
    expect(newChild.parentId).toBeNull();
    expect(newChild.components.transform.x).toBe(60);
    expect(newChild.components.transform.y).toBe(60);
  });

  it('aborts (returns false) when a child cannot be accepted by the grandparent', () => {
    // Setup: outer frame > inner section > nested section
    // Unwrapping inner section would try to move nested section into outer frame,
    // but sections can only be children of other sections — reject.
    const graph = createStandaloneSceneGraph();
    const outerFrame = createNode('frame', { x: 0, y: 0, width: 500, height: 500 });
    const innerSection = createNode('section', { x: 50, y: 50, width: 200, height: 200 });
    const nestedSection = createNode('section', { x: 10, y: 10, width: 50, height: 50 });
    graph.addNode(outerFrame);
    graph.addNode(innerSection, outerFrame.id);
    graph.addNode(nestedSection, innerSection.id);

    const result = unwrapContainer(graph, innerSection.id);

    // Unwrap must be rejected — nested section cannot live in a frame
    expect(result).toBe(false);
    // Graph unchanged
    expect(graph.getNode(innerSection.id)).toBeDefined();
    expect(graph.getNode(nestedSection.id)?.parentId).toBe(innerSection.id);
  });
});
