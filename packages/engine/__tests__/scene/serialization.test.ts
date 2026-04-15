import { describe, it, expect } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { serializeSnapshot, deserializeSnapshot, deserializePageFromLegacy } from '../../src/scene/serialization';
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
    expect(serialized.nodes[node.id]!.type).toBe('rect');
    expect(serialized.rootIds).toEqual([node.id]);
  });

  it('handles empty snapshot', () => {
    const graph = new SceneGraph();
    const snapshot = graph.snapshot();

    const serialized = serializeSnapshot(snapshot);

    expect(serialized.formatVersion).toBe(1);
    expect(Object.keys(serialized.nodes)).toHaveLength(0);
    expect(serialized.rootIds).toEqual([]);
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
    expect(deserialized.rootIds).toEqual([node.id]);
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

  it('handles legacy format with rootIds only', () => {
    const node = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    const legacy = {
      formatVersion: 1 as const,
      nodes: { [node.id]: node },
      rootIds: [node.id],
    };

    const deserialized = deserializeSnapshot(legacy);

    expect(deserialized.rootIds).toEqual([node.id]);
    expect(deserialized.nodes.get(node.id)).toBeDefined();
  });

  it('handles legacy multi-page format', () => {
    const node = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    const legacy = {
      formatVersion: 1 as const,
      nodes: { [node.id]: node },
      rootIds: [],
      pages: [{ id: 'page_1', name: 'Page 1' }],
      pageChildren: { page_1: [node.id] },
      activePageId: 'page_1',
    };

    const deserialized = deserializeSnapshot(legacy);

    // When rootIds is empty but legacy multi-page format exists, it extracts active page roots
    expect(deserialized.rootIds).toEqual([node.id]);
    expect(deserialized.nodes.get(node.id)).toBeDefined();
  });
});

describe('deserializePageFromLegacy', () => {
  it('extracts a single page from multi-page snapshot', () => {
    const node1 = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    const node2 = createNode('rect', { x: 100, y: 0, width: 50, height: 50 });
    const legacy = {
      formatVersion: 1 as const,
      nodes: { [node1.id]: node1, [node2.id]: node2 },
      rootIds: [],
      pages: [
        { id: 'page_1', name: 'Page 1' },
        { id: 'page_2', name: 'Page 2' },
      ],
      pageChildren: {
        page_1: [node1.id],
        page_2: [node2.id],
      },
      activePageId: 'page_1',
    };

    const page1 = deserializePageFromLegacy(legacy, 'page_1');
    expect(page1).toBeDefined();
    expect(page1!.rootIds).toEqual([node1.id]);
    expect(page1!.nodes.size).toBe(1);
    expect(page1!.nodes.has(node1.id)).toBe(true);

    const page2 = deserializePageFromLegacy(legacy, 'page_2');
    expect(page2).toBeDefined();
    expect(page2!.rootIds).toEqual([node2.id]);
    expect(page2!.nodes.has(node2.id)).toBe(true);
  });

  it('returns undefined for missing page', () => {
    const legacy = {
      formatVersion: 1 as const,
      nodes: {},
      rootIds: [],
      pageChildren: {},
    };

    expect(deserializePageFromLegacy(legacy, 'missing')).toBeUndefined();
  });
});
