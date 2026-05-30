import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { maybeCleanupNode, shouldCleanupNode } from '../../src/operations/cleanup';

describe('shouldCleanupNode', () => {
  it('true when width <= 0', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 0, height: 50, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });

  it('true when height <= 0', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 0, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });

  it('false when dimensions are positive and no validate', () => {
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(false);
  });

  it('false for a path with geometry even when height is 0 (thin stroke / 1px rule)', () => {
    const node = createNode('path', {
      transform: { x: 0, y: 0, width: 14, height: 0, rotation: 0 },
      path: {
        subPaths: [{
          vertices: [
            { x: 0, y: -1, handleIn: null, handleOut: null, vertexType: 'straight' },
            { x: 14, y: 1, handleIn: null, handleOut: null, vertexType: 'straight' },
          ],
          closed: true,
        }],
        fillRule: 'nonzero',
      },
    });
    expect(shouldCleanupNode(node)).toBe(false);
  });

  it('true for a zero-dimension path with no geometry (transparent bounds vector)', () => {
    const node = createNode('path', {
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
      path: { subPaths: [], fillRule: 'nonzero' },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });

  it('true when validate returns true even though dimensions are positive (text empty doc)', () => {
    // Factory seeds an empty PM doc by default; text.cleanup.validate
    // returns true for that case.
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 24, rotation: 0 },
    });
    expect(shouldCleanupNode(node)).toBe(true);
  });
});

describe('maybeCleanupNode', () => {
  it('removes node and returns true when shouldCleanupNode is true', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(node);
    // Drive width to zero post-add so addNode validation (if any) doesn't
    // interfere with the setup.
    graph.updateComponent(node.id, 'transform', { width: 0 });

    expect(maybeCleanupNode(graph, node.id)).toBe(true);
    expect(graph.getNode(node.id)).toBeUndefined();
  });

  it('returns false when node is not present', () => {
    const graph = createStandaloneSceneGraph();
    expect(maybeCleanupNode(graph, 'missing')).toBe(false);
  });

  it('returns false and keeps node when shouldCleanupNode is false', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(node);
    expect(maybeCleanupNode(graph, node.id)).toBe(false);
    expect(graph.getNode(node.id)).toBeDefined();
  });
});
