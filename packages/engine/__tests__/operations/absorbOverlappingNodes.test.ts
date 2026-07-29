import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { absorbOverlappingNodes } from '../../src/operations/absorbOverlappingNodes';

describe('absorbOverlappingNodes', () => {
  it('absorbs siblings whose center falls inside the section bounds', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    const inside = createNode('rect', { transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 } });
    const outside = createNode('rect', { transform: { x: 300, y: 300, width: 20, height: 20, rotation: 0 } });
    graph.addNode(section);
    graph.addNode(inside);
    graph.addNode(outside);

    absorbOverlappingNodes(graph, section.id);

    expect(graph.getNode(inside.id)!.parentId).toBe(section.id);
    expect(graph.getNode(outside.id)!.parentId).toBeNull();
  });

  it('skips siblings rejected by canAcceptChild (e.g., a slice which is rootOnly)', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    const slice = createNode('slice', { transform: { x: 50, y: 50, width: 20, height: 20, rotation: 0 } });
    graph.addNode(section);
    graph.addNode(slice);

    absorbOverlappingNodes(graph, section.id);

    // Slice is rootOnly — must stay at root, not absorbed.
    expect(graph.getNode(slice.id)!.parentId).toBeNull();
  });

  it('does not absorb siblings when section has zero width or height (degenerate bounds)', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { transform: { x: 0, y: 0, width: 0, height: 100, rotation: 0 } });
    const sibling = createNode('rect', { transform: { x: 0, y: 50, width: 10, height: 10, rotation: 0 } });
    graph.addNode(section);
    graph.addNode(sibling);

    absorbOverlappingNodes(graph, section.id);

    // width === 0 triggers the early-return guard before any sibling iteration.
    expect(graph.getNode(sibling.id)!.parentId).toBeNull();
  });

  it('skips siblings larger than the container in either dimension', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const wider = createNode('rect', { transform: { x: -50, y: 25, width: 200, height: 50, rotation: 0 } });
    const taller = createNode('rect', { transform: { x: 25, y: -50, width: 50, height: 200, rotation: 0 } });
    const smaller = createNode('rect', { transform: { x: 25, y: 25, width: 50, height: 50, rotation: 0 } });
    graph.addNode(section);
    graph.addNode(wider);
    graph.addNode(taller);
    graph.addNode(smaller);

    absorbOverlappingNodes(graph, section.id);

    // Larger-than-container siblings stay put; only the truly contained one is absorbed.
    expect(graph.getNode(wider.id)!.parentId).toBeNull();
    expect(graph.getNode(taller.id)!.parentId).toBeNull();
    expect(graph.getNode(smaller.id)!.parentId).toBe(section.id);
  });

  it('preserves absolute positions of absorbed siblings', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 150, y: 150, width: 10, height: 10, rotation: 0 } });
    graph.addNode(section);
    graph.addNode(child);

    absorbOverlappingNodes(graph, section.id);

    const absorbed = graph.getNode(child.id)!;
    expect(absorbed.parentId).toBe(section.id);
    expect(absorbed.components.transform.x).toBe(50);
    expect(absorbed.components.transform.y).toBe(50);
  });
});
