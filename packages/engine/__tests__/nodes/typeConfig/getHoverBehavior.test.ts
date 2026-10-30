import { describe, it, expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { getHoverBehavior } from '@repo/engine/nodes';

describe('getHoverBehavior', () => {
  it('returns "body" for leaves', () => {
    const graph = createStandaloneSceneGraph();
    for (const type of [
      'rect',
      'ellipse',
      'text',
      'line',
      'arrow',
      'image',
      'path',
      'slice',
    ] as const) {
      const node = createTestNode(type);
      graph.addNode(node);
      expect(getHoverBehavior(graph, node)).toBe('body');
    }
  });

  it('returns "body" for an empty frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    graph.addNode(frame);
    expect(getHoverBehavior(graph, frame)).toBe('body');
  });

  it('returns "label-only" for a top-level frame with children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    graph.addNode(frame);
    const child = createTestNode('rect');
    graph.addNode(child, frame.id);
    expect(getHoverBehavior(graph, frame)).toBe('label-only');
  });

  it('returns "body" for a nested frame even when it has children', () => {
    // Nested frames are drilled into via their body — only top-level frames
    // gate access through the label.
    const graph = createStandaloneSceneGraph();
    const outer = createTestNode('frame');
    const inner = createTestNode('frame');
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    graph.addNode(createTestNode('rect'), inner.id);
    // Read the inner node back from the graph so parentId reflects the
    // post-addNode shadow (createTestNode returns a parentId-null instance).
    expect(getHoverBehavior(graph, graph.getNode(inner.id)!)).toBe('body');
  });

  it('returns body for an empty section and label-only after adding children', () => {
    const graph = createStandaloneSceneGraph();
    const empty = createTestNode('section');
    graph.addNode(empty);
    expect(getHoverBehavior(graph, empty)).toBe('body');

    const populated = createTestNode('section');
    graph.addNode(populated);
    graph.addNode(createTestNode('rect'), populated.id);
    expect(getHoverBehavior(graph, populated)).toBe('label-only');
  });

  it('returns "body" for a variant frame even when it has children', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'v1', variantAxes: [] },
      componentVariant: { coordinates: {} },
    });
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    graph.addNode(variant, set.id);
    graph.addNode(createTestNode('rect'), variant.id);
    expect(getHoverBehavior(graph, variant)).toBe('body');
    expect(getHoverBehavior(graph, set)).toBe('label-only');
  });

  it('returns "body" for an instance', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createTestNode('frame', {
      instance: { componentSetId: 'cs1', variantId: 'v1' },
    });
    graph.addNode(instance);
    expect(getHoverBehavior(graph, instance)).toBe('body');
  });
});
