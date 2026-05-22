import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, getHoverBehavior } from '@repo/engine/nodes';

describe('getHoverBehavior', () => {
  it('returns "body" for leaves', () => {
    const graph = createStandaloneSceneGraph();
    for (const type of ['rect', 'ellipse', 'text', 'line', 'arrow', 'image', 'path', 'slice'] as const) {
      const node = createNode(type);
      graph.addNode(node);
      expect(getHoverBehavior(graph, node)).toBe('body');
    }
  });

  it('returns "body" for an empty frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame');
    graph.addNode(frame);
    expect(getHoverBehavior(graph, frame)).toBe('body');
  });

  it('returns "label-only" for a top-level frame with children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame');
    graph.addNode(frame);
    const child = createNode('rect');
    graph.addNode(child, frame.id);
    expect(getHoverBehavior(graph, frame)).toBe('label-only');
  });

  it('returns "body" for a nested frame even when it has children', () => {
    // Nested frames are drilled into via their body — only top-level frames
    // gate access through the label.
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame');
    const inner = createNode('frame');
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    graph.addNode(createNode('rect'), inner.id);
    // Read the inner node back from the graph so parentId reflects the
    // post-addNode shadow (createNode returns a parentId-null instance).
    expect(getHoverBehavior(graph, graph.getNode(inner.id)!)).toBe('body');
  });

  it('returns "label-only" for a section regardless of children', () => {
    const graph = createStandaloneSceneGraph();
    const empty = createNode('section');
    graph.addNode(empty);
    expect(getHoverBehavior(graph, empty)).toBe('label-only');

    const populated = createNode('section');
    graph.addNode(populated);
    graph.addNode(createNode('rect'), populated.id);
    expect(getHoverBehavior(graph, populated)).toBe('label-only');
  });

  it('returns "body" for a variant frame even when it has children', () => {
    const graph = createStandaloneSceneGraph();
    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'v1' },
      component: { isComponent: true },
    });
    graph.addNode(set);
    const variant = createNode('frame', { component: { isComponent: true } });
    graph.addNode(variant, set.id);
    graph.addNode(createNode('rect'), variant.id);
    expect(getHoverBehavior(graph, variant)).toBe('body');
    expect(getHoverBehavior(graph, set)).toBe('label-only');
  });

  it('returns "body" for an instance', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createNode('frame', {
      instance: { mainComponentId: 'cs1', activeVariantId: 'v1' },
    });
    graph.addNode(instance);
    expect(getHoverBehavior(graph, instance)).toBe('body');
  });
});
