import { describe, it, expect } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { serializeSnapshot, deserializeSnapshot } from '../../src/scene/serialization';
import { createNode } from '../../src/nodes/factory';

describe('serializeSnapshot', () => {
  it('converts Map-based snapshot to plain objects', () => {
    const graph = new SceneGraph();
    const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
    graph.addNode(node);
    const snapshot = graph.snapshot();

    const serialized = serializeSnapshot(snapshot);

    expect(serialized.formatVersion).toBe(1);
    expect(serialized.nodes).not.toBeInstanceOf(Map);
    expect(serialized.nodes[node.id]).toBeDefined();
    expect(serialized.nodes[node.id].type).toBe('rect');
    expect(serialized.pages).toBeDefined();
    expect(serialized.pageChildren).toBeDefined();
  });

  it('serializes colorStyles', () => {
    const graph = new SceneGraph();
    graph.addColorStyle({ id: 'cs1', name: 'Red', paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } });
    const snapshot = graph.snapshot();

    const serialized = serializeSnapshot(snapshot);

    expect(serialized.colorStyles).toBeDefined();
    expect(serialized.colorStyles!['cs1']).toBeDefined();
    expect(serialized.colorStyles!['cs1'].name).toBe('Red');
  });

  it('handles empty snapshot', () => {
    const graph = new SceneGraph();
    const snapshot = graph.snapshot();

    const serialized = serializeSnapshot(snapshot);

    expect(serialized.formatVersion).toBe(1);
    expect(Object.keys(serialized.nodes)).toHaveLength(0);
  });
});

describe('deserializeSnapshot', () => {
  it('converts plain objects back to Map-based snapshot', () => {
    const graph = new SceneGraph();
    const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
    graph.addNode(node);
    const snapshot = graph.snapshot();
    const serialized = serializeSnapshot(snapshot);

    const deserialized = deserializeSnapshot(serialized);

    expect(deserialized.nodes).toBeInstanceOf(Map);
    expect(deserialized.nodes.get(node.id)).toBeDefined();
    expect(deserialized.pageChildren).toBeDefined();
    expect(deserialized.pages).toBeDefined();
  });

  it('round-trips correctly via graph restore', () => {
    const graph = new SceneGraph();
    const node = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
    graph.addNode(node);
    const snapshot = graph.snapshot();

    const serialized = serializeSnapshot(snapshot);
    const deserialized = deserializeSnapshot(serialized);

    const graph2 = new SceneGraph();
    graph2.restore(deserialized);

    expect(graph2.getNode(node.id)).toBeDefined();
    expect(graph2.getNode(node.id)!.components.transform.x).toBe(10);
    expect(graph2.getRootIds()).toEqual([node.id]);
  });

  it('restores colorStyles as Map', () => {
    const graph = new SceneGraph();
    graph.addColorStyle({ id: 'cs1', name: 'Red', paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } });
    const snapshot = graph.snapshot();
    const serialized = serializeSnapshot(snapshot);

    const deserialized = deserializeSnapshot(serialized);

    expect(deserialized.colorStyles).toBeInstanceOf(Map);
    expect(deserialized.colorStyles!.get('cs1')!.name).toBe('Red');
  });

  it('handles legacy format with rootIds', () => {
    const node = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    const legacy = {
      formatVersion: 1 as const,
      nodes: { [node.id]: node },
      rootIds: [node.id],
    };

    const deserialized = deserializeSnapshot(legacy);

    expect(deserialized.pages).toHaveLength(1);
    expect(deserialized.pages![0].name).toBe('Page 1');
    expect(deserialized.pageChildren!.get('page_1')).toEqual([node.id]);
  });
});
