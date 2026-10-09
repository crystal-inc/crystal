import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';

describe('independent scene change consumers', () => {
  it('retains precise changes for a slower reader despite another reader and legacy drains', () => {
    const graph = createStandaloneSceneGraph();
    const node = { ...createTestNode('rect'), id: 'shared' };
    graph.addNode(node);
    const first = graph.createChangeReader();
    const second = graph.createChangeReader();
    try {
      graph.updateComponent(node.id, 'transform', { x: 12 });
      expect(first.read().nodes).toEqual(new Set(['shared']));
      graph.getRecentTouchedComponents();
      graph.getRecentChangedNodeIds();
      graph.updateComponent(node.id, 'appearance', { opacity: 0.5 });
      const changes = second.read();
      expect(changes.nodes).toEqual(new Set(['shared']));
      expect(changes.touches.get('shared')).toEqual(
        new Set(['transform', 'appearance']),
      );
      expect(second.read().nodes.size).toBe(0);
      expect(first.read().touches.get('shared')).toEqual(
        new Set(['appearance']),
      );
    } finally {
      first.dispose();
      second.dispose();
      graph.destroy();
    }
  });

  it('keeps structural replacement a full update even when followed by precise edits', () => {
    const graph = createStandaloneSceneGraph();
    const reader = graph.createChangeReader();
    try {
      graph.addNode({ ...createTestNode('rect'), id: 'shared' });
      graph.updateComponent('shared', 'transform', { x: 12 });
      expect(reader.read().touches.has('shared')).toBe(false);
      graph.updateComponent('shared', 'transform', { x: 20 });
      graph.removeNode('shared');
      graph.addNode({ ...createTestNode('rect'), id: 'shared' });
      graph.updateComponent('shared', 'appearance', { opacity: 0.5 });
      const changes = reader.read();
      expect(changes.nodes).toEqual(new Set(['shared']));
      expect(changes.touches.size).toBe(0);
      expect(changes.transformPositionOnly.size).toBe(0);
    } finally {
      reader.dispose();
      graph.destroy();
    }
  });

  it('retires only the closed reader and releases pending delivery on graph destruction', () => {
    const graph = createStandaloneSceneGraph();
    const closed = graph.createChangeReader();
    const remaining = graph.createChangeReader();
    graph.addNode({ ...createTestNode('rect'), id: 'shared' });
    closed.dispose();
    closed.dispose();
    graph.updateComponent('shared', 'transform', { x: 50 });
    expect(closed.read().nodes.size).toBe(0);
    expect(remaining.read().nodes).toEqual(new Set(['shared']));
    graph.removeNode('shared');
    graph.destroy();
    expect(remaining.read().nodes.size).toBe(0);
    remaining.dispose();
  });
});
