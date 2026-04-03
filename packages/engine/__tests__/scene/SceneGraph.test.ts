import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode, setIdGenerator } from '../../src/nodes/factory';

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
  });

  describe('colorStyles', () => {
    it('starts with empty styles', () => {
      const graph = new SceneGraph();
      expect(graph.getColorStyles().size).toBe(0);
    });

    it('adds a color style', () => {
      const graph = new SceneGraph();
      const vBefore = graph.getVersion();
      graph.addColorStyle({
        id: 'style-1',
        name: 'Brand Red',
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      });
      expect(graph.getColorStyles().size).toBe(1);
      expect(graph.getColorStyle('style-1')?.name).toBe('Brand Red');
      expect(graph.getVersion()).toBeGreaterThan(vBefore);
    });

    it('updates a color style', () => {
      const graph = new SceneGraph();
      graph.addColorStyle({ id: 'style-1', name: 'Red', paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } });
      graph.updateColorStyle('style-1', { name: 'Brand Red' });
      expect(graph.getColorStyle('style-1')?.name).toBe('Brand Red');
    });

    it('removes a color style', () => {
      const graph = new SceneGraph();
      graph.addColorStyle({ id: 'style-1', name: 'Red', paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } });
      graph.removeColorStyle('style-1');
      expect(graph.getColorStyles().size).toBe(0);
    });

    it('includes colorStyles in snapshot', () => {
      const graph = new SceneGraph();
      graph.addColorStyle({ id: 'style-1', name: 'Red', paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } });
      const snap = graph.snapshot();
      expect(snap.colorStyles).toBeDefined();
      expect(snap.colorStyles!.size).toBe(1);
    });

    it('restores colorStyles from snapshot', () => {
      const graph = new SceneGraph();
      graph.addColorStyle({ id: 'style-1', name: 'Red', paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } });
      const snap = graph.snapshot();
      const graph2 = new SceneGraph();
      graph2.restore(snap);
      expect(graph2.getColorStyles().size).toBe(1);
      expect(graph2.getColorStyle('style-1')?.name).toBe('Red');
    });

    it('restores snapshot without colorStyles (backwards compat)', () => {
      const graph = new SceneGraph();
      const snap = { nodes: new Map(), rootIds: [] };
      graph.restore(snap);
      expect(graph.getColorStyles().size).toBe(0);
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
});
