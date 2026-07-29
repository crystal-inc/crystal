import { describe, expect, it, beforeEach } from 'vitest';
import { setIdGenerator, uniformValue } from '@repo/shared';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { getNodeStrokeOutset, getNodeVisualBounds } from '../../src/geometry/bounds';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('getNodeStrokeOutset', () => {
  it('returns 0 when node has no strokes', () => {
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    expect(getNodeStrokeOutset(node)).toBe(0);
  });

  it('returns width for outside strokes', () => {
    const node = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    node.components.strokes = { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(10), opacity: 1, position: 'outside', visible: true }] };
    expect(getNodeStrokeOutset(node)).toBe(10);
  });

  it('returns half-width for center strokes', () => {
    const node = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    node.components.strokes = { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(8), opacity: 1, position: 'center', visible: true }] };
    expect(getNodeStrokeOutset(node)).toBe(4);
  });

  it('returns 0 for inside strokes', () => {
    const node = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    node.components.strokes = { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(10), opacity: 1, position: 'inside', visible: true }] };
    expect(getNodeStrokeOutset(node)).toBe(0);
  });

  it('returns max across multiple strokes; ignores invisible ones', () => {
    const node = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    node.components.strokes = {
      strokes: [
        { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(4), opacity: 1, position: 'center', visible: true },
        { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(20), opacity: 1, position: 'outside', visible: false },
        { paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(6), opacity: 1, position: 'outside', visible: true },
      ],
    };
    expect(getNodeStrokeOutset(node)).toBe(6);
  });
});

describe('getNodeVisualBounds', () => {
  it('matches transform bounds when no strokes', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', { transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 } });
    graph.addNode(node);
    expect(getNodeVisualBounds(graph, node.id)).toEqual({ x: 10, y: 20, width: 100, height: 50 });
  });

  it('extends transform bounds by outside stroke width', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('frame', { transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 } });
    node.components.strokes = { strokes: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, weight: uniformValue(10), opacity: 1, position: 'outside', visible: true }] };
    graph.addNode(node);
    expect(getNodeVisualBounds(graph, node.id)).toEqual({ x: 90, y: 90, width: 220, height: 220 });
  });
});
