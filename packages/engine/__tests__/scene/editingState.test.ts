import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, isTextEditable } from '@repo/engine/nodes';
import { getEditingNode, isTextEditingActive } from '@repo/engine/scene';

describe('isTextEditable (capability)', () => {
  it('returns false for null/undefined', () => {
    expect(isTextEditable(null)).toBe(false);
    expect(isTextEditable(undefined)).toBe(false);
  });

  it('returns true for a text node', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    expect(isTextEditable(node)).toBe(true);
  });

  it('returns false for non-text node types (rect, frame, ellipse)', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(isTextEditable(rect)).toBe(false);
    expect(isTextEditable(frame)).toBe(false);
    expect(isTextEditable(ellipse)).toBe(false);
  });
});

describe('getEditingNode (runtime resolve)', () => {
  it('returns null when nodeId is null', () => {
    const graph = createStandaloneSceneGraph();
    expect(getEditingNode(null, graph)).toBeNull();
  });

  it('returns null when graph is null/undefined', () => {
    expect(getEditingNode('any-id', null)).toBeNull();
    expect(getEditingNode('any-id', undefined)).toBeNull();
  });

  it('returns null when nodeId does not match any node in the graph', () => {
    const graph = createStandaloneSceneGraph();
    expect(getEditingNode('missing-id', graph)).toBeNull();
  });

  it('returns the BaseNode when nodeId exists in graph (regardless of type)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(rect);
    const resolved = getEditingNode(rect.id, graph);
    expect(resolved).not.toBeNull();
    expect(resolved!.id).toBe(rect.id);
    expect(resolved!.type).toBe('rect');
  });
});

describe('isTextEditingActive (composer)', () => {
  it('returns false when nothing is being edited', () => {
    const graph = createStandaloneSceneGraph();
    expect(isTextEditingActive(null, graph)).toBe(false);
  });

  it('returns false when graph is unavailable', () => {
    expect(isTextEditingActive('any-id', null)).toBe(false);
  });

  it('returns false when editing nodeId is stale (node removed)', () => {
    const graph = createStandaloneSceneGraph();
    expect(isTextEditingActive('missing-id', graph)).toBe(false);
  });

  it('returns true when editing a text node', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    graph.addNode(text);
    expect(isTextEditingActive(text.id, graph)).toBe(true);
  });

  it('returns false when the editing node is not text-editable (e.g. rect)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(rect);
    expect(isTextEditingActive(rect.id, graph)).toBe(false);
  });
});
