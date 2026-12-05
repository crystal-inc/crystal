import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, isTextEditable } from '@repo/engine/nodes';
import { getEditingNode, isTextEditingActive } from '@repo/engine/scene';

describe('text editing state', () => {
  it('defines text editability from the node capability', () => {
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    expect(isTextEditable(null)).toBe(false);
    expect(isTextEditable(undefined)).toBe(false);
    expect(
      isTextEditable(createNode('text', { transform: { ...box, height: 24 } })),
    ).toBe(true);
    for (const type of ['rect', 'frame', 'ellipse'] as const) {
      expect(isTextEditable(createNode(type, { transform: box })), type).toBe(
        false,
      );
    }
  });

  it('does not resolve or activate editing without a graph', () => {
    expect(getEditingNode('any-id', null)).toBeNull();
    expect(getEditingNode('any-id', undefined)).toBeNull();
    expect(isTextEditingActive('any-id', null)).toBe(false);
  });

  it('resolves a live node but activates text editing only while a text node exists', () => {
    const graph = createStandaloneSceneGraph();
    expect(getEditingNode(null, graph)).toBeNull();
    expect(isTextEditingActive(null, graph)).toBe(false);
    expect(getEditingNode('missing-id', graph)).toBeNull();
    expect(isTextEditingActive('missing-id', graph)).toBe(false);

    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    graph.addNode(rect);
    expect(getEditingNode(rect.id, graph)).toMatchObject({
      id: rect.id,
      type: 'rect',
    });
    expect(isTextEditingActive(rect.id, graph)).toBe(false);

    graph.addNode(text);
    expect(isTextEditingActive(text.id, graph)).toBe(true);
    graph.removeNode(text.id);
    expect(isTextEditingActive(text.id, graph)).toBe(false);
  });
});
