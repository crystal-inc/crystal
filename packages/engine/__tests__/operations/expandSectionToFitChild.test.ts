import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { expandSectionToFitChild } from '../../src/operations/expandSectionToFitChild';

describe('SceneGraph auto-grow integration', () => {
  it('grows the section when a child is added beyond bounds', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { x: 0, y: 0, width: 50, height: 50 });
    graph.addNode(section);

    const child = createNode('rect', { x: 100, y: 100, width: 20, height: 20 });
    graph.addNode(child, section.id);

    const t = graph.getNode(section.id)!.components.transform;
    expect(t.width).toBeGreaterThanOrEqual(120);
    expect(t.height).toBeGreaterThanOrEqual(120);
  });

  it('grows when a child is moved beyond bounds', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { x: 0, y: 0, width: 100, height: 100 });
    const child = createNode('rect', { x: 10, y: 10, width: 20, height: 20 });
    graph.addNode(section);
    graph.addNode(child, section.id);

    graph.updateComponent(child.id, 'transform', { x: 200, y: 200 });

    const t = graph.getNode(section.id)!.components.transform;
    expect(t.width).toBeGreaterThanOrEqual(220);
    expect(t.height).toBeGreaterThanOrEqual(220);
  });
});

describe('SceneGraph nested-section auto-grow', () => {
  it('expands BOTH outer and inner sections when a deep child grows beyond inner bounds', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('section', { x: 0, y: 0, width: 200, height: 200 });
    const inner = createNode('section', { x: 10, y: 10, width: 50, height: 50 });
    const child = createNode('rect', { x: 5, y: 5, width: 10, height: 10 });
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    graph.addNode(child, inner.id);

    // Move child beyond inner's bounds AND beyond outer's bounds.
    graph.updateComponent(child.id, 'transform', { x: 500, y: 500 });

    const outerT = graph.getNode(outer.id)!.components.transform;
    // Outer section must have grown to fit: without the Set-based guard the
    // boolean flag is still true when maybeExpandParentSection recurses for
    // the outer section, causing outer to stay at width=200.
    expect(outerT.width).toBeGreaterThan(200);
    expect(outerT.height).toBeGreaterThan(200);
  });
});

describe('SceneGraph 3-level nested-section auto-grow', () => {
  it('expands all three sections when a deep child grows beyond all nested bounds', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('section', { x: 0, y: 0, width: 200, height: 200 });
    const mid = createNode('section', { x: 10, y: 10, width: 100, height: 100 });
    const inner = createNode('section', { x: 5, y: 5, width: 50, height: 50 });
    const child = createNode('rect', { x: 5, y: 5, width: 10, height: 10 });
    graph.addNode(outer);
    graph.addNode(mid, outer.id);
    graph.addNode(inner, mid.id);
    graph.addNode(child, inner.id);

    // Move child to a deeply-out-of-bounds position.
    graph.updateComponent(child.id, 'transform', { x: 500, y: 500 });

    const outerT = graph.getNode(outer.id)!.components.transform;
    const midT = graph.getNode(mid.id)!.components.transform;
    const innerT = graph.getNode(inner.id)!.components.transform;
    // All three should have grown beyond their original bounds.
    expect(outerT.width).toBeGreaterThan(200);
    expect(midT.width).toBeGreaterThan(100);
    expect(innerT.width).toBeGreaterThan(50);
  });
});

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
