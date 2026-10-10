import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph, SceneSchemaError } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';

describe('independent scene change consumers', () => {
  it('retains precise changes for a slower reader despite another reader and coherent journal drains', () => {
    const graph = createStandaloneSceneGraph();
    const node = { ...createTestNode('rect'), id: 'shared' };
    graph.addNode(node);
    const first = graph.createChangeReader();
    const second = graph.createChangeReader();
    try {
      graph.updateComponent(node.id, 'transform', { x: 12 });
      expect(new Set(first.read().keys())).toEqual(new Set(['shared']));
      graph.getRecentNodeChanges();
      graph.updateComponent(node.id, 'appearance', { opacity: 0.5 });
      const changes = second.read();
      expect(new Set(changes.keys())).toEqual(new Set(['shared']));
      expect(changes.get('shared')?.touched).toEqual(
        new Set(['transform', 'appearance']),
      );
      expect(second.read().size).toBe(0);
      expect(first.read().get('shared')?.touched).toEqual(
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
      expect(reader.read().get('shared')?.touched).toBeUndefined();
      graph.updateComponent('shared', 'transform', { x: 20 });
      graph.removeNode('shared');
      graph.addNode({ ...createTestNode('rect'), id: 'shared' });
      graph.updateComponent('shared', 'appearance', { opacity: 0.5 });
      const changes = reader.read();
      expect(new Set(changes.keys())).toEqual(new Set(['shared']));
      expect(changes.get('shared')?.touched).toBeUndefined();
      expect(changes.get('shared')?.positionOnly).toBeUndefined();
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
    expect(closed.read().size).toBe(0);
    expect(new Set(remaining.read().keys())).toEqual(new Set(['shared']));
    graph.removeNode('shared');
    graph.destroy();
    expect(remaining.read().size).toBe(0);
    remaining.dispose();
  });

  it('keeps precision monotone independently and detaches metadata across reads', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('rect'), id: 'shared' });
    const first = graph.createChangeReader();
    const second = graph.createChangeReader();
    try {
      graph.updateComponent('shared', 'transform', { x: 12 });
      const earlier = first.read();
      expect(earlier.get('shared')?.positionOnly).toBe(true);
      graph.getRecentNodeChanges();
      graph.updateComponent('shared', 'transform', { width: 180 });
      const accumulated = second.read();
      expect(accumulated.get('shared')?.touched).toEqual(
        new Set(['transform']),
      );
      expect(accumulated.get('shared')?.positionOnly).toBe(false);
      expect(first.read().get('shared')?.positionOnly).toBe(false);
      expect(earlier.get('shared')?.positionOnly).toBe(true);
    } finally {
      first.dispose();
      second.dispose();
      graph.destroy();
    }
  });

  it('revokes unread position precision after an observer fails without advancing the version', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('reader-shadow-failure'));
    const a = { ...createTestNode('rect'), id: 'invalid' };
    const b = { ...createTestNode('rect'), id: 'position' };
    graph.addNode(a);
    graph.addNode(b);
    const reader = graph.createChangeReader();
    try {
      nodes.get(b.id)!.set('transform:x', 17);
      const version = graph.getVersion();
      expect(() =>
        nodes.get(a.id)!.set('transform:basis', { rotation: 0, skew: 90 }),
      ).toThrow(SceneSchemaError);
      expect(graph.getVersion()).toBe(version);
      expect(reader.read().get(b.id)?.positionOnly).toBe(false);
    } finally {
      reader.dispose();
      graph.destroy();
      doc.destroy();
    }
  });
});
