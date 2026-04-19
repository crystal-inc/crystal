import { describe, it, expect } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';

describe('auto-layout backward compatibility', () => {
  it('frames default to layout: null (no auto-layout)', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    graph.addNode(frame);
    const node = graph.getNode(frame.id)!;
    expect(node.components.children?.layout).toBeNull();
  });

  it('can add layout config to a frame', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal',
        primaryAxisAlign: 'min',
        crossAxisAlign: 'min',
        paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
        gap: 8,
        itemReverseZIndex: false,
      },
    });
    const node = graph.getNode(frame.id)!;
    expect(node.components.children?.layout).toBeDefined();
    expect(node.components.children!.layout!.gap).toBe(8);
  });

  it('can remove layout config from a frame', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'vertical', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        gap: 0, itemReverseZIndex: false,
      },
    });
    graph.updateComponent(frame.id, 'children', { layout: null });
    const node = graph.getNode(frame.id)!;
    expect(node.components.children?.layout).toBeNull();
  });

  it('snapshot/restore preserves layout config', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'center', crossAxisAlign: 'center',
        paddingTop: 16, paddingRight: 16, paddingBottom: 16, paddingLeft: 16,
        gap: 12, itemReverseZIndex: false,
      },
    });
    const snap = graph.snapshot();
    const newGraph = new SceneGraph();
    newGraph.restore(snap);
    const restored = newGraph.getNode(frame.id)!;
    expect(restored.components.children!.layout!.gap).toBe(12);
    expect(restored.components.children!.layout!.primaryAxisAlign).toBe('center');
  });

  it('old snapshots without layout field restore correctly', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    graph.addNode(frame);
    const snap = graph.snapshot();
    const oldNode = snap.nodes.get(frame.id)!;
    if (oldNode.components.children) {
      delete (oldNode.components.children as any).layout;
    }
    const newGraph = new SceneGraph();
    newGraph.restore(snap);
    const restored = newGraph.getNode(frame.id)!;
    expect(restored.components.children?.layout).toBeUndefined();
  });

  it('layoutChild component can be set on child nodes', () => {
    const graph = new SceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    const rect = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    graph.addNode(frame);
    graph.addNode(rect, frame.id);
    graph.updateComponent(rect.id, 'layoutChild', {
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
    const child = graph.getNode(rect.id)!;
    expect(child.components.layoutChild?.sizingAlongPrimary).toBe('fill');
  });
});
