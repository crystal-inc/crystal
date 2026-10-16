import { describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { expandComponentGeometryDirtyIds } from '../../src/systems/SpatialIndexSystem';

const componentSet = () =>
  createNode('frame', {
    componentSet: { defaultVariantId: 'missing', variantAxes: [] },
  });

describe('component geometry dirtiness', () => {
  it('walks shared ancestor chains in linear work', () => {
    const graph = createStandaloneSceneGraph();
    try {
      graph.batchUpdate(() => {
        for (let i = 0; i < 500; i++) {
          const node = createNode('frame');
          node.id = `n${i}`;
          graph.addNode(node, i === 0 ? null : `n${i - 1}`);
        }
      });
      const dirty = new Set(graph.getAllNodes().keys());
      const reads = vi.spyOn(graph, 'getNode');
      expect(
        expandComponentGeometryDirtyIds(
          graph,
          'page',
          createTestComponentIndex(graph),
          dirty,
        ),
      ).toEqual(dirty);
      expect(reads.mock.calls.length).toBeLessThanOrEqual(3 * dirty.size);
    } finally {
      graph.destroy();
    }
  });

  it('keeps full-rebuild sentinel identity without reading the scene', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const reads = vi.spyOn(graph, 'getNode');
      const dirty = new Set(['__all__']);
      expect(
        expandComponentGeometryDirtyIds(
          graph,
          'page',
          createTestComponentIndex(graph),
          dirty,
        ),
      ).toBe(dirty);
      expect(reads).not.toHaveBeenCalled();
    } finally {
      graph.destroy();
    }
  });

  it('preserves nested source order and ignores missing or foreign-page instances', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const outer = componentSet(),
        inner = componentSet(),
        child = createNode('rect'),
        local = createNode('rect');
      graph.addNode(outer);
      graph.addNode(inner, outer.id);
      graph.addNode(child, inner.id);
      graph.addNode(local);
      const components = createTestComponentIndex(graph);
      const instances = vi.spyOn(components, 'getInstances').mockReturnValue([
        { pageId: 'other', nodeId: child.id },
        { pageId: 'page', nodeId: 'removed' },
        { pageId: 'page', nodeId: local.id },
      ]);
      const dirty = new Set([child.id, inner.id, 'removed']);
      expect([
        ...expandComponentGeometryDirtyIds(graph, 'page', components, dirty),
      ]).toEqual([...dirty, local.id]);
      expect(instances.mock.calls).toEqual([
        [{ pageId: 'page', nodeId: inner.id }],
        [{ pageId: 'page', nodeId: outer.id }],
      ]);
    } finally {
      graph.destroy();
    }
  });

  it('keeps instance consumers when only source membership changed, including a consumer whose own box is otherwise unchanged', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const source = componentSet();
      const layer = createNode('frame');
      const instance = createNode('rect');
      graph.addNode(source);
      graph.addNode(layer, source.id);
      graph.addNode(instance);
      const components = createTestComponentIndex(graph);
      vi.spyOn(components, 'getInstances').mockReturnValue([
        { pageId: 'page', nodeId: instance.id },
      ]);
      const sourceChanges = new Set([layer.id, instance.id]);
      expect([
        ...expandComponentGeometryDirtyIds(
          graph,
          'page',
          components,
          sourceChanges,
          new Set(),
        ),
      ]).toEqual([instance.id]);
    } finally {
      graph.destroy();
    }
  });

  it('reads the new owner after reparenting and recovers after a dependency read throws', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const a = componentSet(),
        b = componentSet(),
        child = createNode('rect');
      graph.addNode(a);
      graph.addNode(b);
      graph.addNode(child, a.id);
      const components = createTestComponentIndex(graph),
        dirty = new Set([child.id]);
      const instances = vi.spyOn(components, 'getInstances');
      expandComponentGeometryDirtyIds(graph, 'page', components, dirty);
      expect(instances).toHaveBeenLastCalledWith({
        pageId: 'page',
        nodeId: a.id,
      });
      graph.moveNode(child.id, b.id);
      instances.mockImplementationOnce(() => {
        throw new Error('dependency read');
      });
      expect(() =>
        expandComponentGeometryDirtyIds(graph, 'page', components, dirty),
      ).toThrow('dependency read');
      expect(
        expandComponentGeometryDirtyIds(graph, 'page', components, dirty),
      ).toEqual(dirty);
      expect(instances).toHaveBeenLastCalledWith({
        pageId: 'page',
        nodeId: b.id,
      });
      graph.removeNode(child.id);
      instances.mockClear();
      expect(
        expandComponentGeometryDirtyIds(graph, 'page', components, dirty),
      ).toEqual(dirty);
      expect(instances).not.toHaveBeenCalled();
    } finally {
      graph.destroy();
    }
  });
});
