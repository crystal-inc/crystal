import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';
import type { BaseNode } from '../../src/nodes/types';

function makeNode(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

function makeGraph(): SceneGraph {
  return new SceneGraph();
}

describe('SceneGraph', () => {
  describe('addNode', () => {
    it('adds a root node', () => {
      const g = makeGraph();
      const node = createNode('rect');
      g.addNode(node);
      expect(g.getNode(node.id)).toBeDefined();
      expect(g.getRootIds()).toContain(node.id);
    });

    it('adds a child node to a frame', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const rect = createNode('rect');
      g.addNode(rect, frame.id);
      const parent = g.getNode(frame.id)!;
      expect(parent.components.children!.childrenIds).toContain(rect.id);
      expect(g.getNode(rect.id)!.parentId).toBe(frame.id);
    });

    it('inserts at specific index', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const a = createNode('rect');
      g.addNode(a, frame.id);
      const b = createNode('rect');
      g.addNode(b, frame.id, 0);
      const parent = g.getNode(frame.id)!;
      expect(parent.components.children!.childrenIds).toEqual([b.id, a.id]);
    });

    it('increments version', () => {
      const g = makeGraph();
      const v0 = g.getVersion();
      g.addNode(createNode('rect'));
      expect(g.getVersion()).toBe(v0 + 1);
    });
  });

  describe('removeNode', () => {
    it('removes a root node', () => {
      const g = makeGraph();
      const node = createNode('rect');
      g.addNode(node);
      g.removeNode(node.id);
      expect(g.getNode(node.id)).toBeUndefined();
      expect(g.getRootIds()).not.toContain(node.id);
    });

    it('removes recursively (descendants)', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const child = createNode('rect');
      g.addNode(child, frame.id);
      g.removeNode(frame.id);
      expect(g.getNode(child.id)).toBeUndefined();
    });

    it('removes from parent childrenIds', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const child = createNode('rect');
      g.addNode(child, frame.id);
      g.removeNode(child.id);
      expect(
        g.getNode(frame.id)!.components.children!.childrenIds,
      ).not.toContain(child.id);
    });
  });

  describe('moveNode', () => {
    it('moves a root node into a frame', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const rect = createNode('rect');
      g.addNode(rect);
      g.moveNode(rect.id, frame.id);
      expect(g.getRootIds()).not.toContain(rect.id);
      expect(g.getNode(frame.id)!.components.children!.childrenIds).toContain(
        rect.id,
      );
      expect(g.getNode(rect.id)!.parentId).toBe(frame.id);
    });

    it('moves a child to root', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const rect = createNode('rect');
      g.addNode(rect, frame.id);
      g.moveNode(rect.id, null);
      expect(g.getRootIds()).toContain(rect.id);
      expect(
        g.getNode(frame.id)!.components.children!.childrenIds,
      ).not.toContain(rect.id);
    });
  });

  describe('updateNode', () => {
    it('updates BaseNode-level fields', () => {
      const g = makeGraph();
      const node = createNode('rect');
      g.addNode(node);
      g.updateNode(node.id, { name: 'My Rect' });
      expect(g.getNode(node.id)!.name).toBe('My Rect');
    });
  });

  describe('updateComponent', () => {
    it('updates a component partially', () => {
      const g = makeGraph();
      const node = createNode('rect', {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      });
      g.addNode(node);
      g.updateComponent(node.id, 'transform', { x: 50, y: 50 });
      expect(g.getNode(node.id)!.components.transform.x).toBe(50);
      expect(g.getNode(node.id)!.components.transform.width).toBe(100);
    });

    it('increments version on update', () => {
      const g = makeGraph();
      const node = createNode('rect');
      g.addNode(node);
      const v = g.getVersion();
      g.updateComponent(node.id, 'transform', { x: 10 });
      expect(g.getVersion()).toBe(v + 1);
    });
  });

  describe('reorderChildren', () => {
    it('reorders child nodes', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const a = createNode('rect');
      const b = createNode('rect');
      g.addNode(a, frame.id);
      g.addNode(b, frame.id);
      g.reorderChildren(frame.id, [b.id, a.id]);
      expect(g.getNode(frame.id)!.components.children!.childrenIds).toEqual([
        b.id,
        a.id,
      ]);
    });
  });

  describe('reorderRootIds', () => {
    it('reorders root nodes', () => {
      const g = makeGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      g.addNode(a);
      g.addNode(b);
      g.reorderRootIds([b.id, a.id]);
      expect(g.getRootIds()).toEqual([b.id, a.id]);
    });
  });

  describe('reads', () => {
    it('getParent returns parent node', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const rect = createNode('rect');
      g.addNode(rect, frame.id);
      expect(g.getParent(rect.id)?.id).toBe(frame.id);
    });

    it('getParent returns null for root nodes', () => {
      const g = makeGraph();
      const rect = createNode('rect');
      g.addNode(rect);
      expect(g.getParent(rect.id)).toBeNull();
    });

    it('getChildren returns child nodes', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      const rect = createNode('rect');
      g.addNode(rect, frame.id);
      expect(g.getChildren(frame.id).map((n) => n.id)).toEqual([rect.id]);
    });

    it('getChildren returns [] for non-container nodes', () => {
      const g = makeGraph();
      const rect = createNode('rect');
      g.addNode(rect);
      expect(g.getChildren(rect.id)).toEqual([]);
    });

    it('getRootIds starts empty for a fresh graph', () => {
      const g = makeGraph();
      expect(g.getRootIds()).toEqual([]);
    });
  });

  describe('snapshot / restore', () => {
    it('restores to a previous state', () => {
      const g = makeGraph();
      const node = createNode('rect');
      g.addNode(node);
      const snap = g.snapshot();
      g.removeNode(node.id);
      expect(g.getNode(node.id)).toBeUndefined();
      g.restore(snap);
      expect(g.getNode(node.id)).toBeDefined();
    });

    it('snapshot is a deep copy (mutations do not leak)', () => {
      const g = makeGraph();
      const node = createNode('rect');
      g.addNode(node);
      const snap = g.snapshot();
      g.updateComponent(node.id, 'transform', { x: 999 });
      expect(snap.nodes.get(node.id)!.components.transform.x).toBe(0);
    });

    it('snapshot preserves rootIds', () => {
      const g = makeGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      g.addNode(a);
      g.addNode(b);
      const snap = g.snapshot();
      expect(snap.rootIds).toEqual([a.id, b.id]);
    });

    it('restore rebuilds rootIds from snapshot', () => {
      const g = makeGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      g.addNode(a);
      g.addNode(b);
      const snap = g.snapshot();

      g.removeNode(a.id);
      expect(g.getRootIds()).toEqual([b.id]);

      g.restore(snap);
      expect(g.getRootIds()).toEqual([a.id, b.id]);
    });
  });

  describe('change tracking', () => {
    it('tracks changed node IDs on updateComponent', () => {
      const graph = new SceneGraph();
      const node = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
      graph.addNode(node);
      graph.getRecentChangedNodeIds(); // clear from addNode

      graph.updateComponent(node.id, 'transform', { x: 50 });
      const changed = graph.getRecentChangedNodeIds();
      expect(changed).toContain(node.id);
    });

    it('tracks changed node IDs on updateNode', () => {
      const graph = new SceneGraph();
      const node = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
      graph.addNode(node);
      graph.getRecentChangedNodeIds();

      graph.updateNode(node.id, { name: 'renamed' });
      const changed = graph.getRecentChangedNodeIds();
      expect(changed).toContain(node.id);
    });

    it('returns __all__ on structural changes', () => {
      const graph = new SceneGraph();
      const node = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
      graph.addNode(node);
      const changed = graph.getRecentChangedNodeIds();
      expect(changed).toContain('__all__');
    });

    it('getRecentChangedNodeIds clears the set', () => {
      const graph = new SceneGraph();
      const node = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
      graph.addNode(node);
      graph.getRecentChangedNodeIds();

      graph.updateComponent(node.id, 'transform', { x: 10 });
      graph.getRecentChangedNodeIds();
      const second = graph.getRecentChangedNodeIds();
      expect(second.size).toBe(0);
    });

    it('accumulates multiple changed IDs between flushes', () => {
      const graph = new SceneGraph();
      const a = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
      const b = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
      graph.addNode(a);
      graph.addNode(b);
      graph.getRecentChangedNodeIds();

      graph.updateComponent(a.id, 'transform', { x: 1 });
      graph.updateComponent(b.id, 'transform', { x: 2 });
      const changed = graph.getRecentChangedNodeIds();
      expect(changed).toContain(a.id);
      expect(changed).toContain(b.id);
      expect(changed).not.toContain('__all__');
    });
  });

  describe('direct mutation', () => {
    it('updateComponent mutates node in-place (same reference in map)', () => {
      const graph = new SceneGraph();
      const node = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
      graph.addNode(node);

      const before = graph.getNode(node.id);
      graph.updateComponent(node.id, 'transform', { x: 50 });
      const after = graph.getNode(node.id);

      expect(after).toBe(before); // same reference
      expect(after!.components.transform.x).toBe(50);
    });

    it('updateNode mutates node in-place', () => {
      const graph = new SceneGraph();
      const node = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
      graph.addNode(node);

      const before = graph.getNode(node.id);
      graph.updateNode(node.id, { name: 'renamed' });
      const after = graph.getNode(node.id);

      expect(after).toBe(before);
      expect(after!.name).toBe('renamed');
    });
  });

  describe('removeComponent', () => {
    it('removes an optional component from a node', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      g.updateComponent(frame.id, 'component', { isComponent: true });
      expect(g.getNode(frame.id)!.components.component).toBeDefined();

      g.removeComponent(frame.id, 'component');
      expect(g.getNode(frame.id)!.components.component).toBeUndefined();
    });

    it('increments version', () => {
      const g = makeGraph();
      const frame = createNode('frame');
      g.addNode(frame);
      g.updateComponent(frame.id, 'component', { isComponent: true });
      const v = g.getVersion();
      g.removeComponent(frame.id, 'component');
      expect(g.getVersion()).toBe(v + 1);
    });

    it('does nothing for missing node', () => {
      const g = makeGraph();
      g.removeComponent('missing', 'component'); // no throw
    });
  });

  describe('migration on restore', () => {
    it('migrates legacy hex effect colors on restore', () => {
      const graph = new SceneGraph();
      const node = createNode('rect');
      graph.addNode(node);
      const stored = graph.getNode(node.id)!;
      (stored.components as any).effects = {
        effects: [{
          type: 'dropShadow',
          visible: true,
          color: '#ff0000',
          offset: { x: 0, y: 4 },
          radius: 4,
          spread: 0,
        }],
      };
      const snapshot = graph.snapshot();

      const graph2 = new SceneGraph();
      graph2.restore(snapshot);
      const restored = graph2.getNode(node.id)!;
      const effect = restored.components.effects!.effects[0]!;
      expect(effect.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    });
  });

  describe('batchUpdate', () => {
    it('increments version once for multiple mutations', () => {
      const graph = new SceneGraph();
      const node1 = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
      const node2 = createNode('rect', { x: 20, y: 0, width: 10, height: 10 });
      const vBefore = graph.getVersion();
      graph.batchUpdate(() => {
        graph.addNode(node1);
        graph.addNode(node2);
      });
      expect(graph.getVersion()).toBe(vBefore + 1);
      expect(graph.getAllNodes().size).toBe(2);
    });

    it('handles nested batchUpdate', () => {
      const graph = new SceneGraph();
      const vBefore = graph.getVersion();
      graph.batchUpdate(() => {
        graph.batchUpdate(() => {
          graph.addNode(createNode('rect', { x: 0, y: 0, width: 10, height: 10 }));
        });
        graph.addNode(createNode('rect', { x: 20, y: 0, width: 10, height: 10 }));
      });
      expect(graph.getVersion()).toBe(vBefore + 1);
    });

    it('bumps structural version when structural changes happen in batch', () => {
      const graph = new SceneGraph();
      const sBefore = graph.getStructuralVersion();
      graph.batchUpdate(() => {
        graph.addNode(createNode('rect', { x: 0, y: 0, width: 10, height: 10 }));
      });
      expect(graph.getStructuralVersion()).toBe(sBefore + 1);
    });

    it('does not bump version if no mutations happen in batch', () => {
      const graph = new SceneGraph();
      const vBefore = graph.getVersion();
      graph.batchUpdate(() => {
        // empty batch
      });
      expect(graph.getVersion()).toBe(vBefore);
    });
  });

  describe('NodeLifecycleHooks', () => {
    it('fires onNodeAdded', () => {
      const graph = new SceneGraph();
      const added: string[] = [];
      graph.setHooks({ onNodeAdded: (node) => added.push(node.id) });
      const node = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
      graph.addNode(node);
      expect(added).toEqual([node.id]);
    });

    it('fires onNodeRemoved for node and descendants', () => {
      const graph = new SceneGraph();
      const removed: string[] = [];
      graph.setHooks({ onNodeRemoved: (id) => removed.push(id) });
      const frame = createNode('frame', { x: 0, y: 0, width: 100, height: 100 });
      const child = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
      graph.addNode(frame);
      graph.addNode(child, frame.id);
      graph.removeNode(frame.id);
      expect(removed).toContain(frame.id);
      expect(removed).toContain(child.id);
    });

    it('fires onComponentChanged on updateComponent', () => {
      const graph = new SceneGraph();
      const changes: [string, string][] = [];
      graph.setHooks({ onComponentChanged: (nodeId, key) => changes.push([nodeId, key]) });
      const node = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
      graph.addNode(node);
      graph.updateComponent(node.id, 'transform', { x: 50 });
      expect(changes).toContainEqual([node.id, 'transform']);
    });

    it('fires onComponentChanged on removeComponent', () => {
      const graph = new SceneGraph();
      const changes: [string, string][] = [];
      graph.setHooks({ onComponentChanged: (nodeId, key) => changes.push([nodeId, key]) });
      const frame = createNode('frame', { x: 0, y: 0, width: 100, height: 100 });
      graph.addNode(frame);
      graph.updateComponent(frame.id, 'component', { isComponent: true });
      graph.removeComponent(frame.id, 'component');
      expect(changes).toContainEqual([frame.id, 'component']);
    });
  });
});
