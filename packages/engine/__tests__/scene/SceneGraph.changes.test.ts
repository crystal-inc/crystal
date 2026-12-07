import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CompactDocument, CompactSceneGraph } from '@repo/engine/compact';
import { SceneGraph, SceneSchemaError } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';

describe('independent scene change consumers', () => {
  it.each(['yjs', 'compact'])(
    'certifies only unmixed reorders of existing siblings on %s',
    (kind) => {
      const doc = new CompactDocument();
      doc.transact(null, () =>
        doc.create('page', 'p', {
          'sys:name': 'Page',
          'sys:placement': { parentId: null, index: 'a0' },
        }),
      );
      const graph =
        kind === 'compact'
          ? new CompactSceneGraph(doc, 'p')
          : createStandaloneSceneGraph();
      const reader = graph.createChangeReader();
      try {
        graph.addNode({ ...createTestNode('frame'), id: 'parent' });
        graph.addNode({ ...createTestNode('frame'), id: 'other' });
        for (const id of ['a', 'b'])
          graph.addNode({ ...createTestNode('rect'), id }, 'parent');
        graph.reorderChildren('parent', ['b', 'a']);
        // The unread creation wins over the later placement write.
        expect(reader.read().get('a')?.siblingOrderOnly).toBeUndefined();
        graph.reorderChildren('parent', ['a', 'b']);
        const reordered = reader.read();
        for (const id of ['a', 'b']) {
          expect(reordered.get(id)?.siblingOrderOnly).toBe(true);
          expect(reordered.get(id)?.touched).toBeUndefined();
        }
        graph.batchUpdate(() => {
          graph.reorderChildren('parent', ['b', 'a']);
          graph.updateComponent('a', 'transform', { width: 77 });
        });
        const mixed = reader.read();
        expect(mixed.get('a')?.siblingOrderOnly).toBeUndefined();
        expect(mixed.get('b')?.siblingOrderOnly).toBe(true);
        graph.updateComponent('a', 'transform', { width: 88 });
        graph.reorderChildren('parent', ['a', 'b']);
        graph.updateComponent('b', 'appearance', { opacity: 0.3 });
        const accumulated = reader.read();
        expect(accumulated.get('a')?.siblingOrderOnly).toBeUndefined();
        expect(accumulated.get('b')?.siblingOrderOnly).toBeUndefined();
        graph.batchUpdate(() => {
          graph.reorderChildren('parent', ['b', 'a']);
          graph.updateNode('a', { name: 'Renamed' });
        });
        expect(reader.read().get('a')?.siblingOrderOnly).toBeUndefined();
        graph.moveNode('a', 'other');
        graph.moveNode('a', 'parent');
        graph.moveNode('a', 'parent', 0);
        expect(reader.read().get('a')?.siblingOrderOnly).toBeUndefined();
      } finally {
        reader.dispose();
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it('distinguishes undo and redo of a reorder from undo of a reparent', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const origin = Symbol('sibling-order');
    const graph = new SceneGraph(doc, nodes, origin);
    graph.addNode({ ...createTestNode('frame'), id: 'frame' });
    for (const id of ['a', 'b'])
      graph.addNode({ ...createTestNode('rect'), id }, 'frame');
    const undo = new Y.UndoManager(nodes, {
      trackedOrigins: new Set([origin]),
    });
    const reader = graph.createChangeReader();
    try {
      graph.reorderChildren('frame', ['b', 'a']);
      reader.read();
      undo.undo();
      expect(graph.getChildIds('frame')).toEqual(['a', 'b']);
      expect(reader.read().get('a')?.siblingOrderOnly).toBe(true);
      undo.redo();
      expect(graph.getChildIds('frame')).toEqual(['b', 'a']);
      expect(reader.read().get('a')?.siblingOrderOnly).toBe(true);
      undo.stopCapturing();
      graph.moveNode('a', null);
      reader.read();
      undo.undo();
      expect(graph.getNode('a')?.parentId).toBe('frame');
      expect(reader.read().get('a')?.siblingOrderOnly).toBeUndefined();
    } finally {
      reader.dispose();
      undo.destroy();
      graph.destroy();
      doc.destroy();
    }
  });

  it.each(['yjs', 'compact'])(
    'retains only the first relevant pre-edit value on %s',
    (kind) => {
      const doc = new CompactDocument();
      doc.transact(null, () =>
        doc.create('page', 'p', {
          'sys:name': 'Page',
          'sys:placement': { parentId: null, index: 'a0' },
        }),
      );
      const graph =
        kind === 'yjs'
          ? createStandaloneSceneGraph()
          : new CompactSceneGraph(doc, 'p');
      const reader = graph.createChangeReader(new Set(['image']));
      const ordinary = graph.createChangeReader();
      try {
        const node = createTestNode('image');
        graph.addNode(node);
        graph.updateComponent(node.id, 'image', { src: 'first' });
        expect(reader.read().get(node.id)?.previous).toBeNull();
        graph.updateComponent(node.id, 'transform', { x: 10 });
        expect(reader.read().get(node.id)?.previous).toBeUndefined();
        graph.updateComponent(node.id, 'image', { src: 'second' });
        graph.updateComponent(node.id, 'image', { src: 'third' });
        expect(
          reader.read().get(node.id)?.previous?.components.image?.src,
        ).toBe('first');
        expect(ordinary.read().get(node.id)?.previous).toBeUndefined();
      } finally {
        reader.dispose();
        ordinary.dispose();
        graph.destroy();
        doc.destroy();
      }
    },
  );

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
