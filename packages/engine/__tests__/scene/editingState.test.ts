import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { isTextEditingActive } from '@repo/engine/scene';

describe('isTextEditingActive', () => {
  it('returns false when editingNodeId is null', () => {
    const graph = createStandaloneSceneGraph();
    expect(isTextEditingActive(null, graph)).toBe(false);
  });

  it('returns false when graph is null/undefined', () => {
    expect(isTextEditingActive('any-id', null)).toBe(false);
    expect(isTextEditingActive('any-id', undefined)).toBe(false);
  });

  it('returns false when the node does not exist in the graph', () => {
    const graph = createStandaloneSceneGraph();
    expect(isTextEditingActive('missing-id', graph)).toBe(false);
  });

  it('returns true when editing a text node', () => {
    const graph = createStandaloneSceneGraph();
    const textNode = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    graph.addNode(textNode);
    expect(isTextEditingActive(textNode.id, graph)).toBe(true);
  });

  it('returns false when the editing node is not text-editable (e.g. rect)', () => {
    const graph = createStandaloneSceneGraph();
    const rectNode = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(rectNode);
    expect(isTextEditingActive(rectNode.id, graph)).toBe(false);
  });
});
