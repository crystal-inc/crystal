import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';

describe('auto-layout config storage', () => {
  it('frames default to layout: null (no auto-layout)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    const node = graph.getNode(frame.id)!;
    expect(node.components.children?.layout).toBeNull();
  });

  it('can add layout config to a frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal',
        primaryAxisAlign: 'min',
        crossAxisAlign: 'min',
        paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
        gap: 8,
        itemReverseZIndex: false,
        widthSizing: 'hug', heightSizing: 'hug',
      },
    });
    const node = graph.getNode(frame.id)!;
    expect(node.components.children?.layout).toBeDefined();
    expect(node.components.children!.layout!.gap).toBe(8);
  });

  it('can remove layout config from a frame', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'vertical', primaryAxisAlign: 'min', crossAxisAlign: 'min',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        gap: 0, itemReverseZIndex: false,
        widthSizing: 'hug', heightSizing: 'hug',
      },
    });
    graph.updateComponent(frame.id, 'children', { layout: null });
    const node = graph.getNode(frame.id)!;
    expect(node.components.children?.layout).toBeNull();
  });

  it('layout config round-trips through Y.Map storage', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', {
      layout: {
        mode: 'horizontal', primaryAxisAlign: 'center', crossAxisAlign: 'center',
        paddingTop: 16, paddingRight: 16, paddingBottom: 16, paddingLeft: 16,
        gap: 12, itemReverseZIndex: false,
        widthSizing: 'fixed', heightSizing: 'fixed',
      },
    });
    const restored = graph.getNode(frame.id)!;
    expect(restored.components.children!.layout!.gap).toBe(12);
    expect(restored.components.children!.layout!.primaryAxisAlign).toBe('center');
  });

  it('children component without layout field reads back as no layout', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    graph.addNode(frame);
    const restored = graph.getNode(frame.id)!;
    expect(restored.components.children?.layout ?? undefined).toBeUndefined();
  });

  it('layoutChild component can be set on child nodes', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } });
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } });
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
