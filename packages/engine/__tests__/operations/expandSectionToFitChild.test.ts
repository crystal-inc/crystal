import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { expandSectionToFitChild } from '../../src/operations/expandSectionToFitChild';

describe('expandSectionToFitChild', () => {
  it('grows the section bounding box when a child sits outside current bounds', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { x: 0, y: 0, width: 100, height: 100 });
    const child = createNode('rect', { x: 150, y: 150, width: 20, height: 20 });
    graph.addNode(section);
    graph.addNode(child, section.id);

    expandSectionToFitChild(graph, section.id, child.id);

    const t = graph.getNode(section.id)!.components.transform;
    expect(t.x).toBe(0);
    expect(t.y).toBe(0);
    expect(t.x + t.width).toBeGreaterThanOrEqual(170);
    expect(t.y + t.height).toBeGreaterThanOrEqual(170);
  });

  it('does not shrink when child moves inward', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { x: 0, y: 0, width: 200, height: 200 });
    const child = createNode('rect', { x: 50, y: 50, width: 10, height: 10 });
    graph.addNode(section);
    graph.addNode(child, section.id);

    expandSectionToFitChild(graph, section.id, child.id);

    const t = graph.getNode(section.id)!.components.transform;
    expect(t.width).toBe(200);
    expect(t.height).toBe(200);
  });
});
