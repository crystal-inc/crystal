import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { duplicateNodes } from '../../src/operations/duplicateNodes';

describe('duplicateNodes', () => {
  it('duplicates a single root node — new id, same parent, preserves children', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400 } });
    graph.addNode(parent);
    const source = createNode('rect', { transform: { x: 10, y: 20, width: 50, height: 50 } });
    graph.addNode(source, parent.id);
    const child = createNode('rect', { transform: { x: 5, y: 5, width: 10, height: 10 } });
    graph.addNode(child, source.id);

    const [newId] = duplicateNodes(graph, [source.id]);
    expect(newId).toBeDefined();
    expect(newId).not.toBe(source.id);

    const newNode = graph.getNode(newId!)!;
    expect(newNode.parentId).toBe(parent.id);

    // Should have one child (cloned child under new root)
    const newChildren = graph.getChildIds(newId!);
    expect(newChildren).toHaveLength(1);
    expect(newChildren[0]).not.toBe(child.id);
  });

  it('duplicates multiple nodes — returns array in input order', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    const b = createNode('rect', { transform: { x: 100, y: 0, width: 50, height: 50 } });
    graph.addNode(a);
    graph.addNode(b);

    const newIds = duplicateNodes(graph, [a.id, b.id]);
    expect(newIds).toHaveLength(2);
    expect(newIds[0]).not.toBe(a.id);
    expect(newIds[1]).not.toBe(b.id);
    expect(newIds[0]).not.toBe(newIds[1]);
  });

  it('variant of ComponentSet duplicates as an instance (frame with instance component)', () => {
    const graph = createStandaloneSceneGraph();

    // Build a ComponentSet with one variant
    const set = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 100 } });
    graph.addNode(set);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'component', { isComponent: true });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'component', { isComponent: true });
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });

    const [newId] = duplicateNodes(graph, [variant.id]);
    expect(newId).toBeDefined();

    const newNode = graph.getNode(newId!)!;
    expect(newNode.components.instance).toBeDefined();
    expect(newNode.components.instance?.mainComponentId).toBe(set.id);
    expect(newNode.components.instance?.activeVariantId).toBe(variant.id);
  });

  it('variant instance lands as sibling of the ComponentSet, not inside it', () => {
    const graph = createStandaloneSceneGraph();

    const outerFrame = createNode('frame', { transform: { x: 0, y: 0, width: 800, height: 600 } });
    graph.addNode(outerFrame);

    const set = createNode('frame', { transform: { x: 0, y: 0, width: 200, height: 100 } });
    graph.addNode(set, outerFrame.id);
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: '' });
    graph.updateComponent(set.id, 'component', { isComponent: true });
    graph.updateComponent(set.id, 'children', {});

    const variant = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'component', { isComponent: true });
    graph.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });

    const [newId] = duplicateNodes(graph, [variant.id]);
    expect(newId).toBeDefined();

    const newNode = graph.getNode(newId!)!;
    // Must be inside outerFrame (sibling of set), NOT inside the set
    expect(newNode.parentId).toBe(outerFrame.id);

    // The set's children should still be just the one variant
    expect(graph.getChildIds(set.id)).toHaveLength(1);
    expect(graph.getChildIds(set.id)[0]).toBe(variant.id);
  });

  it('silently skips missing source ids and returns only successful duplicates', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 50, height: 50 } });
    graph.addNode(rect);

    const result = duplicateNodes(graph, ['does-not-exist', rect.id, 'also-missing']);
    expect(result).toHaveLength(1);
    expect(result[0]).not.toBe(rect.id);
  });

  it('deep-clone preserves child→parent relationships under new ids', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    graph.addNode(root);
    const child1 = createNode('rect', { transform: { x: 5, y: 5, width: 20, height: 20 } });
    graph.addNode(child1, root.id);
    const child2 = createNode('rect', { transform: { x: 30, y: 5, width: 20, height: 20 } });
    graph.addNode(child2, root.id);

    const [newRootId] = duplicateNodes(graph, [root.id]);
    expect(newRootId).toBeDefined();

    const newRootChildren = graph.getChildIds(newRootId!);
    expect(newRootChildren).toHaveLength(2);
    // Each cloned child should point at the new root, not the original
    for (const childId of newRootChildren) {
      const c = graph.getNode(childId)!;
      expect(c.parentId).toBe(newRootId);
      expect(childId).not.toBe(child1.id);
      expect(childId).not.toBe(child2.id);
    }
  });
});
